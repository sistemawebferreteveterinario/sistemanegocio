/**
 * Fases 3 a 5 — Cola de operaciones hechas sin internet y su envío.
 *
 * Ventas, aperturas y cierres de caja, ingresos/egresos y abonos hechos sin
 * internet se guardan en SQLite (operaciones_pendientes) con:
 *   * datos  → lo que recibe el servidor (sync_offline_op),
 *   * recibo → lo necesario para reimprimir el ticket o recibo.
 * Al volver el internet se envían EN ORDEN (la apertura antes que sus ventas,
 * el cierre después), de a una. Cada operación tiene un identificador fijo:
 * reenviarla nunca la duplica en la nube.
 */
import { useSyncExternalStore } from 'react'
import { getSupabase } from '@/lib/supabase'
import { toUserMessage } from '@/lib/errors'
import type { Json } from '@/types/database'
import { getDevice } from '@/features/auth/device'
import { isDesktop } from './platform'
import { getLocalDb } from './localDb'
import { getConnectionState } from './connection'

export type PaymentMethodCode = 'cash' | 'card' | 'transfer'

/** Lo que se envía al servidor. */
export interface OfflineSaleOp {
  op_id: string
  seller_id: string
  occurred_at: string
  invoice_code: string
  items: Array<{ product_unit_id: string; quantity: number; discount_amount: number; unit_price: number }>
  payments: Array<{ method: PaymentMethodCode; amount: number; reference: string | null; bank_account_id: string | null }>
  customer_id: string | null
  /** Cliente ocasional: solo el nombre (sin registrarlo). */
  customer_label?: string | null
  global_discount: number
  cash_received: number | null
  due_date: string | null
  notes: string
  cash_session_id: string | null
}

/** Lo necesario para imprimir el ticket sin internet. */
export interface OfflineReceipt {
  invoice_code: string
  created_at: string
  seller_name: string
  customer_id: string | null
  customer_name: string | null
  prev_balance: number
  credit: number
  new_balance: number
  due_date: string | null
  lines: Array<{ product_id: string; base_qty: number; name: string; unit: string; unit_symbol?: string | null; quantity: number; unit_price: number; discount: number; total: number }>
  subtotal: number
  discount: number
  total: number
  payments: Array<{ method: PaymentMethodCode; amount: number }>
  cash_received: number
  change: number
}

interface OpBase { op_id: string; seller_id: string; occurred_at: string }
export interface CashOpenOp extends OpBase { session_id: string; register_id: string; opening_amount: number; notes: string }
export interface CashCloseOp extends OpBase { session_id: string; counted_amount: number; expected_estimate: number | null; notes: string }
export interface CashMovementOp extends OpBase { session_id: string | null; type: 'income' | 'expense'; amount: number; description: string }
export interface PaymentOp extends OpBase {
  receipt_code: string
  customer_id: string
  amount: number
  method: PaymentMethodCode
  reference: string
  notes: string
  bank_account_id: string | null
  cash_session_id: string | null
}

/** Recibo de abono sin internet. */
export interface PaymentReceipt {
  code: string
  created_at: string
  seller_name: string
  customer_id: string
  customer_name: string
  id_number: string | null
  method: PaymentMethodCode
  reference: string
  amount: number
  balance_before: number
  balance_after: number
  allocations: Array<{ receivable_id: string; invoice_code: string; amount: number }>
  notes: string
}

/** Resumen de una operación de caja (para la lista y los cálculos). */
export interface CashReceipt { seller_name: string; register_name: string; amount: number; description: string }

export type OpKind = 'venta' | 'apertura' | 'cierre' | 'movimiento' | 'abono'
export type OpStatus = 'pendiente' | 'aplicada' | 'revision' | 'rechazada'

/** Nombre del tipo en la nube. */
export const SERVER_KIND: Record<OpKind, string> = { venta: 'sale', apertura: 'cash_open', cierre: 'cash_close', movimiento: 'cash_movement', abono: 'payment' }

interface QueuedBase {
  id: string
  storeId: string
  /** Número que lleva el papel: factura (F1-000001) o recibo (F1-R000001); vacío en caja. */
  invoice: string
  createdAt: string
  status: OpStatus
  attempts: number
  lastError: string | null
  result: SyncResult | null
  sentAt: string | null
}
export type QueuedSale = QueuedBase & { kind: 'venta'; data: OfflineSaleOp; receipt: OfflineReceipt }
export type QueuedPayment = QueuedBase & { kind: 'abono'; data: PaymentOp; receipt: PaymentReceipt }
export type QueuedCashOpen = QueuedBase & { kind: 'apertura'; data: CashOpenOp; receipt: CashReceipt }
export type QueuedCashClose = QueuedBase & { kind: 'cierre'; data: CashCloseOp; receipt: CashReceipt }
export type QueuedCashMovement = QueuedBase & { kind: 'movimiento'; data: CashMovementOp; receipt: CashReceipt }
export type QueuedOp = QueuedSale | QueuedPayment | QueuedCashOpen | QueuedCashClose | QueuedCashMovement
/** Lo que se guarda al encolar (sin el estado de envío). */
export type NewOp = Pick<QueuedSale, 'kind' | 'data' | 'receipt'> | Pick<QueuedPayment, 'kind' | 'data' | 'receipt'>
  | Pick<QueuedCashOpen, 'kind' | 'data' | 'receipt'> | Pick<QueuedCashClose, 'kind' | 'data' | 'receipt'> | Pick<QueuedCashMovement, 'kind' | 'data' | 'receipt'>

export interface SyncResult {
  status: 'applied' | 'review' | 'rejected'
  sale_id?: string | null
  result_id?: string | null
  invoice_code: string | null
  issues: Array<{ code: string } & Record<string, unknown>>
  error: string | null
  extra?: Record<string, unknown>
}

// ---------------------------------------------------------------- Almacenamiento

/** SQLite en el programa; en memoria para pruebas. */
export interface QueueStore {
  add(op: QueuedOp): Promise<void>
  list(storeId: string): Promise<QueuedOp[]>
  get(id: string): Promise<QueuedOp | null>
  update(id: string, patch: Pick<QueuedOp, 'status' | 'attempts' | 'lastError' | 'result' | 'sentAt'>): Promise<void>
  lastNumber(series: string): Promise<number>
  setLastNumber(series: string, n: number): Promise<void>
}

type Row = { id: string; tienda: string; tipo: string; factura: string | null; datos: string; recibo: string; creado: string; estado: string; intentos: number; ultimo_error: string | null; resultado: string | null; enviado: string | null }
const fromRow = (r: Row): QueuedOp => ({
  id: r.id, storeId: r.tienda, kind: (r.tipo || 'venta') as OpKind, invoice: r.factura ?? '',
  data: JSON.parse(r.datos) as never, receipt: JSON.parse(r.recibo) as never,
  createdAt: r.creado, status: r.estado as OpStatus, attempts: Number(r.intentos), lastError: r.ultimo_error,
  result: r.resultado ? (JSON.parse(r.resultado) as SyncResult) : null, sentAt: r.enviado,
})

function sqliteStore(db: NonNullable<Awaited<ReturnType<typeof getLocalDb>>>): QueueStore {
  return {
    async add(op) {
      await db.execute(
        `INSERT INTO operaciones_pendientes (id, tienda, tipo, factura, datos, recibo, creado, estado)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'pendiente')`,
        [op.id, op.storeId, op.kind, op.invoice, JSON.stringify(op.data), JSON.stringify(op.receipt), op.createdAt],
      )
    },
    async list(storeId) {
      const rows = await db.select<Row[]>('SELECT * FROM operaciones_pendientes WHERE tienda = $1 ORDER BY rowid', [storeId])
      return rows.map(fromRow)
    },
    async get(id) {
      const rows = await db.select<Row[]>('SELECT * FROM operaciones_pendientes WHERE id = $1', [id])
      return rows[0] ? fromRow(rows[0]) : null
    },
    async update(id, p) {
      await db.execute(
        'UPDATE operaciones_pendientes SET estado = $2, intentos = $3, ultimo_error = $4, resultado = $5, enviado = $6 WHERE id = $1',
        [id, p.status, p.attempts, p.lastError, p.result ? JSON.stringify(p.result) : null, p.sentAt],
      )
    },
    async lastNumber(series) {
      const rows = await db.select<Array<{ ultimo: number }>>('SELECT ultimo FROM numeracion WHERE serie = $1', [series])
      return Number(rows[0]?.ultimo ?? 0)
    },
    async setLastNumber(series, n) {
      await db.execute('INSERT INTO numeracion (serie, ultimo) VALUES ($1, $2) ON CONFLICT(serie) DO UPDATE SET ultimo = MAX(numeracion.ultimo, excluded.ultimo)', [series, n])
    },
  }
}

export function memoryStore(): QueueStore {
  const ops = new Map<string, QueuedOp>()
  const nums = new Map<string, number>()
  return {
    async add(op) { if (ops.has(op.id)) throw new Error('Operación repetida'); ops.set(op.id, structuredClone(op)) },
    // En el orden en que se guardaron (como rowid en SQLite).
    async list(storeId) { return [...ops.values()].filter((o) => o.storeId === storeId).map((o) => structuredClone(o)) },
    async get(id) { const o = ops.get(id); return o ? structuredClone(o) : null },
    async update(id, p) { const o = ops.get(id); if (o) ops.set(id, { ...o, ...p } as QueuedOp) },
    async lastNumber(series) { return nums.get(series) ?? 0 },
    async setLastNumber(series, n) { nums.set(series, Math.max(nums.get(series) ?? 0, n)) },
  }
}

let storeOverride: QueueStore | null = null
async function getStore(): Promise<QueueStore | null> {
  if (storeOverride) return storeOverride
  const db = await getLocalDb()
  return db ? sqliteStore(db) : null
}

// ---------------------------------------------------------------- Numeración

export const formatInvoice = (series: string, n: number) => `${series}-${String(n).padStart(6, '0')}`

let lock: Promise<unknown> = Promise.resolve()
/** Ejecuta en orden (dos cobros seguidos nunca toman el mismo número). */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = lock.then(fn, fn)
  lock = next.catch(() => undefined)
  return next
}

export const formatReceipt = (series: string, n: number) => `${series}-R${String(n).padStart(6, '0')}`

/**
 * Guarda una operación. Si lleva número (factura o recibo), toma el siguiente de
 * la serie: el mayor entre lo emitido en este equipo y lo que la nube ya tiene.
 * Se ejecuta en orden: dos operaciones seguidas nunca toman el mismo número y
 * se envían en el orden en que se hicieron.
 */
export function enqueueOp<T extends NewOp>(storeId: string, numbering: { key: string; serverLast: number; format: (n: number) => string } | null,
  build: (number: string) => T): Promise<QueuedOp & T> {
  return serial(async () => {
    const store = await getStore()
    if (!store) throw new Error('No se pudo abrir la base de datos de esta computadora.')
    let n = 0
    let number = ''
    if (numbering) {
      n = Math.max(await store.lastNumber(numbering.key), numbering.serverLast) + 1
      number = numbering.format(n)
    }
    const built = build(number)
    const op = {
      ...built, id: built.data.op_id, storeId, invoice: number, createdAt: built.data.occurred_at,
      status: 'pendiente', attempts: 0, lastError: null, result: null, sentAt: null,
    } as QueuedOp & T
    // Primero el número: si algo falla después, se salta un número pero nunca se repite.
    if (numbering) await store.setLastNumber(numbering.key, n)
    await store.add(op)
    void refreshQueueState(storeId)
    return op
  })
}

/** Venta con el siguiente número de factura de la serie del equipo. */
export function enqueueSale(storeId: string, series: string, serverLast: number, build: (invoice: string) => { data: OfflineSaleOp; receipt: OfflineReceipt }) {
  return enqueueOp(storeId, { key: series, serverLast, format: (n) => formatInvoice(series, n) }, (inv) => ({ kind: 'venta' as const, ...build(inv) }))
}

/** Último número emitido en esta computadora para la serie (0 si ninguno). */
export async function localLastNumber(series: string): Promise<number> {
  const store = await getStore()
  return store ? store.lastNumber(series) : 0
}

export async function listQueue(storeId: string): Promise<QueuedOp[]> {
  const store = await getStore()
  return store ? store.list(storeId) : []
}

export async function getQueuedOp(id: string): Promise<QueuedOp | null> {
  const store = await getStore()
  return store ? store.get(id) : null
}

/**
 * Lo vendido en este equipo que la copia descargada todavía no refleja:
 * se descuenta de las existencias y se suma a la deuda del cliente.
 */
export function unsyncedEffects(ops: QueuedOp[], snapshotAt: string | null) {
  const stock = new Map<string, number>()
  const credit = new Map<string, number>()
  for (const o of notInSnapshot(ops, snapshotAt)) {
    if (o.kind === 'venta') {
      for (const l of o.receipt.lines) stock.set(l.product_id, (stock.get(l.product_id) ?? 0) + l.base_qty)
      if (o.receipt.customer_id && o.receipt.credit > 0) credit.set(o.receipt.customer_id, (credit.get(o.receipt.customer_id) ?? 0) + o.receipt.credit)
    } else if (o.kind === 'abono') {
      const paid = o.receipt.balance_before - o.receipt.balance_after
      credit.set(o.receipt.customer_id, (credit.get(o.receipt.customer_id) ?? 0) - paid)
    }
  }
  return { stock, credit }
}

/** Operaciones que la copia descargada (o la cifra guardada a esa hora) todavía no refleja. */
export function notInSnapshot(ops: QueuedOp[], at: string | null): QueuedOp[] {
  return ops.filter((o) => o.status !== 'rechazada' && (o.status === 'pendiente' || !at || !o.sentAt || o.sentAt > at))
}

// ---------------------------------------------------------------- Estado de la cola

export interface QueueState { pending: number; review: number; rejected: number; syncing: boolean; lastError: string | null; lastSync: string | null }
let qstate: QueueState = { pending: 0, review: 0, rejected: 0, syncing: false, lastError: null, lastSync: null }
const listeners = new Set<() => void>()
function setQ(p: Partial<QueueState>) { qstate = { ...qstate, ...p }; listeners.forEach((l) => l()) }
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const getQueueState = () => qstate
export const useQueueState = () => useSyncExternalStore(subscribe, () => qstate, () => qstate)

export async function refreshQueueState(storeId: string): Promise<void> {
  const ops = await listQueue(storeId).catch(() => [])
  setQ({
    pending: ops.filter((o) => o.status === 'pendiente').length,
    review: ops.filter((o) => o.status === 'revision').length,
    rejected: ops.filter((o) => o.status === 'rechazada').length,
  })
}

// ---------------------------------------------------------------- Envío

/** Errores que no se arreglan reintentando: se deja de enviar hasta que alguien actúe. */
function stopsEverything(e: { hint?: string | null; message?: string; code?: string }) {
  return e.hint === 'DEVICE' || e.hint === 'NO_SERIES' || /Sin acceso/.test(e.message ?? '') || e.code === 'PGRST301'
}

let syncing: Promise<number> | null = null

/** Envía lo pendiente, en orden. Devuelve cuántas operaciones llegaron. Nunca lanza. */
export function syncPending(storeId: string): Promise<number> {
  if (!isDesktop() && !storeOverride) return Promise.resolve(0)
  syncing ??= doSync(storeId).finally(() => { syncing = null })
  return syncing
}

async function doSync(storeId: string): Promise<number> {
  const device = getDevice()
  if (!device || device.storeId !== storeId || getConnectionState() === 'offline') return 0
  const store = await getStore()
  if (!store) return 0
  const pending = (await store.list(storeId)).filter((o) => o.status === 'pendiente')
  if (pending.length === 0) { await refreshQueueState(storeId); return 0 }
  setQ({ syncing: true, lastError: null })
  let sent = 0
  try {
    for (const op of pending) {
      const { data, error } = await getSupabase().rpc('sync_offline_op', {
        p_store_id: storeId, p_device_token: device.token, p_op: { ...op.data, kind: SERVER_KIND[op.kind] } as unknown as Json,
      })
      if (error) {
        const e = error as { hint?: string | null; message?: string; code?: string }
        const msg = toUserMessage(error)
        if (!e.code || stopsEverything(e)) {
          // Sin conexión o un problema del equipo/sesión: se reintenta más tarde.
          await store.update(op.id, { status: 'pendiente', attempts: op.attempts + 1, lastError: msg, result: null, sentAt: null })
          setQ({ lastError: msg })
          break
        }
        // La nube no acepta esta operación (formato, serie): se aparta para revisión y se sigue con las demás.
        await store.update(op.id, { status: 'rechazada', attempts: op.attempts + 1, lastError: msg, result: null, sentAt: new Date().toISOString() })
        continue
      }
      const r = data as unknown as SyncResult
      const status: OpStatus = r.status === 'applied' ? 'aplicada' : r.status === 'review' ? 'revision' : 'rechazada'
      await store.update(op.id, { status, attempts: op.attempts + 1, lastError: r.error, result: r, sentAt: new Date().toISOString() })
      sent++
    }
  } catch (e) {
    setQ({ lastError: toUserMessage(e) })
  } finally {
    setQ({ syncing: false, ...(sent > 0 ? { lastSync: new Date().toISOString() } : {}) })
    await refreshQueueState(storeId)
  }
  return sent
}

/** Para pruebas. */
export function _useMemoryQueue(s: QueueStore | null) {
  storeOverride = s
  qstate = { pending: 0, review: 0, rejected: 0, syncing: false, lastError: null, lastSync: null }
  syncing = null
  lock = Promise.resolve()
}

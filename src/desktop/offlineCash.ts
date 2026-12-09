/**
 * Fase 5 — Caja sin internet.
 *
 * Con internet se guarda la última cifra de la caja de cada persona (y la hora).
 * Sin internet, la caja se calcula en la computadora: esa cifra + lo hecho aquí
 * que la nube todavía no tenía (ventas, abonos, ingresos y egresos). También se
 * puede abrir y cerrar caja: queda en la cola y se envía en orden al volver el
 * internet. El efectivo esperado definitivo lo calcula la nube al recibir el cierre.
 */
import { AppError } from '@/lib/errors'
import type { CashSummary } from '@/features/pos/pos.service'
import { round2 } from '@/features/pos/cart'
import { isDesktop } from './platform'
import { getOfflineActor, requireActor, requireSeries, requireSnapshot } from './offlineContext'
import { enqueueOp, getQueuedOp, listQueue, notInSnapshot, type QueuedOp } from './offlineQueue'

const cashKey = (storeId: string, userId: string) => `pos.cash.${storeId}.${userId}`
type Remembered = { at: string | null; summary: CashSummary | null; partial?: boolean }

/** Guarda la caja tal como la da la nube (se llama con internet). */
export function rememberCash(storeId: string, c: CashSummary | null) {
  const actor = getOfflineActor()
  if (!isDesktop() || !actor) return
  const v: Remembered = { at: new Date().toISOString(), summary: c ? { ...c, offline: undefined, partial: undefined } : null }
  window.localStorage.setItem(cashKey(storeId, actor.userId), JSON.stringify(v))
}

function readRemembered(storeId: string, userId: string): Remembered | undefined {
  try {
    const raw = window.localStorage.getItem(cashKey(storeId, userId))
    if (raw === null) return undefined
    const v = JSON.parse(raw) as unknown
    if (v === null) return { at: null, summary: null }
    if (typeof v === 'object' && v && 'summary' in v) return v as Remembered
    // Formato anterior: solo la caja, sin montos.
    const old = v as { session_id: string; register_id: string; register_name: string; opened_at: string }
    return { at: null, summary: emptySummary({ ...old, opening_amount: 0 }), partial: true }
  } catch {
    return undefined
  }
}

const emptySummary = (b: { session_id: string; register_id: string; register_name: string; opened_at: string; opening_amount: number }): CashSummary => ({
  ...b, cash_sales: 0, cash_payments: 0, income: 0, expense: 0, refunds: 0, voided_same: 0, expected_amount: b.opening_amount,
  sales_count: 0, card_total: 0, transfer_total: 0, credit_total: 0,
})

/**
 * Caja abierta de la persona según lo guardado + lo hecho en esta computadora.
 * Función pura (para pruebas): recibe la base y las operaciones.
 */
export function applyLocalCash(base: CashSummary | null, ops: QueuedOp[], userId: string, partial: boolean): CashSummary | null {
  let cur = base ? { ...base } : null
  let part = partial
  for (const o of ops) {
    if (o.data.seller_id !== userId) continue
    switch (o.kind) {
      case 'apertura':
        cur = emptySummary({ session_id: o.data.session_id, register_id: o.data.register_id, register_name: o.receipt.register_name, opened_at: o.data.occurred_at, opening_amount: o.data.opening_amount })
        part = false
        break
      case 'cierre':
        if (cur && cur.session_id === o.data.session_id) cur = null
        break
      case 'venta':
        if (cur && o.data.cash_session_id === cur.session_id) {
          const by = (m: string) => o.receipt.payments.filter((p) => p.method === m).reduce((a, p) => a + p.amount, 0)
          cur.cash_sales = round2(cur.cash_sales + by('cash'))
          cur.card_total = round2(cur.card_total + by('card'))
          cur.transfer_total = round2(cur.transfer_total + by('transfer'))
          cur.credit_total = round2(cur.credit_total + o.receipt.credit)
          cur.sales_count += 1
        }
        break
      case 'abono':
        if (cur && o.data.method === 'cash' && o.data.cash_session_id === cur.session_id) cur.cash_payments = round2(cur.cash_payments + o.data.amount)
        break
      case 'movimiento':
        if (cur && o.data.session_id === cur.session_id) {
          if (o.data.type === 'income') cur.income = round2(cur.income + o.data.amount)
          else cur.expense = round2(cur.expense - o.data.amount)
        }
        break
    }
  }
  if (!cur) return null
  cur.expected_amount = round2(cur.opening_amount + cur.cash_sales + cur.cash_payments + cur.income + cur.expense + cur.refunds)
  return { ...cur, offline: true, partial: part }
}

/** Caja de quien tiene la sesión, calculada sin internet. */
export async function localCash(storeId: string): Promise<CashSummary | null> {
  const s = requireSnapshot(storeId)
  const actor = getOfflineActor()
  if (!actor) return null
  const rem = readRemembered(storeId, actor.userId)
  let base: CashSummary | null
  let at: string | null
  let partial: boolean
  if (rem) {
    base = rem.summary
    at = rem.at
    partial = !!rem.partial
  } else {
    // Nunca se vio la caja con internet en esta computadora: se usa la descarga
    // (sabe que está abierta y su fondo, no lo vendido antes de la descarga).
    // Si no abrió una, trabaja en la caja compartida (la única abierta), sin poder cerrarla.
    const own = s.open_sessions.find((x) => x.opened_by === actor.userId)
    const o = own ?? (s.open_sessions.length === 1 ? s.open_sessions[0] : undefined)
    base = o ? { ...emptySummary({ session_id: o.id, register_id: o.register_id, register_name: s.registers.find((r) => r.id === o.register_id)?.name ?? 'Caja', opened_at: o.opened_at, opening_amount: Number(o.opening_amount ?? 0) }),
      ...(own ? {} : { opened_by_me: false, can_close: false, opened_by_name: s.members.find((m) => m.user_id === o.opened_by)?.full_name ?? null }) } : null
    at = s.generated_at
    partial = !!o
  }
  return applyLocalCash(base, notInSnapshot(await listQueue(storeId), at), actor.userId, partial)
}

/** Cajas abiertas en la tienda según la descarga y lo hecho aquí (para no abrir dos veces la misma). */
export async function localOpenSessions(storeId: string): Promise<Array<{ id: string; register_id: string; opened_by: string }>> {
  const s = requireSnapshot(storeId)
  const open = new Map(s.open_sessions.map((o) => [o.id, { id: o.id, register_id: o.register_id, opened_by: o.opened_by }]))
  for (const o of notInSnapshot(await listQueue(storeId), s.generated_at)) {
    if (o.kind === 'apertura') open.set(o.data.session_id, { id: o.data.session_id, register_id: o.data.register_id, opened_by: o.data.seller_id })
    if (o.kind === 'cierre') open.delete(o.data.session_id)
  }
  return [...open.values()]
}

/** Cajas para abrir sin internet: primero la asignada a este equipo. */
export function offlineRegisters(storeId: string) {
  const s = requireSnapshot(storeId)
  return s.registers.slice().sort((a, b) => Number(b.id === s.device.register_id) - Number(a.id === s.device.register_id))
}

export async function offlineOpenCash(storeId: string, registerId: string, amount: number, notes: string): Promise<void> {
  const s = requireSnapshot(storeId)
  requireSeries(s)
  const actor = requireActor()
  if (await localCash(storeId)) throw Object.assign(new AppError('Usted ya tiene una caja abierta.'), { hint: 'CASH_ALREADY_OPEN' })
  const reg = s.registers.find((r) => r.id === registerId)
  if (!reg) throw new AppError('Caja no válida o inactiva.')
  if ((await localOpenSessions(storeId)).some((o) => o.register_id === registerId && o.opened_by !== actor.userId)) {
    throw Object.assign(new AppError('Esta caja ya está abierta por otro usuario.'), { hint: 'REGISTER_BUSY' })
  }
  if (!(amount >= 0) || round2(amount) !== amount) throw new AppError('Monto de apertura no válido.')
  const at = new Date().toISOString()
  await enqueueOp(storeId, null, () => ({
    kind: 'apertura' as const,
    data: { op_id: crypto.randomUUID(), seller_id: actor.userId, occurred_at: at, session_id: crypto.randomUUID(), register_id: registerId, opening_amount: amount, notes: notes.trim() },
    receipt: { seller_name: actor.name, register_name: reg.name, amount, description: notes.trim() },
  }))
}

export async function offlineCloseCash(storeId: string, sessionId: string, counted: number, notes: string): Promise<CashSummary> {
  const actor = requireActor()
  const cur = await localCash(storeId)
  if (!cur || cur.session_id !== sessionId) throw new AppError('Esta caja ya no está abierta.')
  if (!(counted >= 0) || round2(counted) !== counted) throw new AppError('Monto contado no válido.')
  const at = new Date().toISOString()
  await enqueueOp(storeId, null, () => ({
    kind: 'cierre' as const,
    data: { op_id: crypto.randomUUID(), seller_id: actor.userId, occurred_at: at, session_id: sessionId, counted_amount: counted, expected_estimate: cur.partial ? null : cur.expected_amount, notes: notes.trim() },
    receipt: { seller_name: actor.name, register_name: cur.register_name, amount: counted, description: notes.trim() },
  }))
  return { ...cur, counted_amount: counted, difference: cur.partial ? undefined : round2(counted - cur.expected_amount) }
}

export async function offlineCashMovement(storeId: string, type: 'income' | 'expense', amount: number, description: string, opId: string): Promise<void> {
  if (await getQueuedOp(opId)) return // doble clic: ya quedó guardado
  const actor = requireActor()
  const cur = await localCash(storeId)
  if (!cur) throw Object.assign(new AppError('Abra su caja para registrar movimientos.'), { hint: 'CASH_SESSION_REQUIRED' })
  if (type === 'expense' && !cur.partial && amount > cur.expected_amount) {
    throw new AppError(`No hay suficiente efectivo en caja (disponible ${cur.expected_amount.toFixed(2)}).`)
  }
  const at = new Date().toISOString()
  await enqueueOp(storeId, null, () => ({
    kind: 'movimiento' as const,
    data: { op_id: opId, seller_id: actor.userId, occurred_at: at, session_id: cur.session_id, type, amount, description: description.trim() },
    receipt: { seller_name: actor.name, register_name: cur.register_name, amount, description: description.trim() },
  }))
}

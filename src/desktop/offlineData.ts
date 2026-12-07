/**
 * Fase 2 — Datos para trabajar sin internet.
 *
 * El programa de escritorio descarga de la nube (device_snapshot) todo lo que
 * necesita una caja: productos, presentaciones y precios, existencias, clientes
 * con saldo, cuentas por cobrar, usuarios y permisos, cajas, bancos y la
 * configuración. Lo guarda en SQLite (tabla datos_descargados) y lo renueva:
 *   * al entrar,
 *   * cada 5 minutos con internet,
 *   * al volver el internet,
 *   * cuando el usuario pulsa «Actualizar ahora».
 *
 * Solo descarga un equipo AUTORIZADO (su token) y una persona con sesión
 * activa en esa tienda; el servidor lo valida. No trae costos ni códigos.
 */
import { useSyncExternalStore } from 'react'
import { getSupabase } from '@/lib/supabase'
import { toUserMessage } from '@/lib/errors'
import { getDevice } from '@/features/auth/device'
import { isDesktop } from './platform'
import { getLocalDb } from './localDb'
import { getConnectionState, onConnectionChange } from './connection'

export const REFRESH_EVERY_MS = 5 * 60_000
/** Pasado este tiempo sin descargar, se avisa que los datos pueden estar viejos. */
export const STALE_AFTER_MS = 24 * 60 * 60_000

export interface SnapshotDevice { id: string; name: string; invoice_series: string | null; register_id: string | null; last_number: number; last_receipt?: number }
export interface SnapshotProduct { id: string; name: string; sku: string | null; barcode: string | null; track_inventory: boolean; min_stock: number | null; base_unit_symbol: string; category_name: string | null; image_path: string | null; quantity: number }
export interface SnapshotPresentation { id: string; product_id: string; name: string; factor: number; price: number; allows_fraction: boolean; is_base: boolean; barcode: string | null; sort_order: number; unit_symbol?: string | null }
export interface SnapshotCustomer { id: string; full_name: string; phone: string | null; id_number: string | null; credit_limit: number; credit_days: number | null; credit_blocked: boolean; balance: number }
export interface SnapshotReceivable { id: string; customer_id: string; sale_id: string; invoice_code: string; original_amount: number; balance: number; due_date: string | null; created_at: string }
export interface SnapshotMember { member_id: string; user_id: string; full_name: string; is_admin: boolean; is_owner: boolean; permissions: string[] }
export interface SnapshotRegister { id: string; name: string }
export interface SnapshotBankAccount { id: string; name: string; bank_name: string | null; accepts_card: boolean; accepts_transfer: boolean }
export interface SnapshotOpenSession { id: string; register_id: string; opened_by: string; opened_at: string; opening_amount?: number }

export interface OfflineSnapshot {
  generated_at: string
  device: SnapshotDevice
  store: Record<string, unknown> & { id: string; name: string; timezone: string }
  settings: Record<string, unknown>
  products: SnapshotProduct[]
  presentations: SnapshotPresentation[]
  customers: SnapshotCustomer[]
  receivables: SnapshotReceivable[]
  members: SnapshotMember[]
  registers: SnapshotRegister[]
  bank_accounts: SnapshotBankAccount[]
  open_sessions: SnapshotOpenSession[]
}

/** Tipos de datos que se guardan, cada uno en su fila. */
export const ENTITIES = ['device', 'store', 'settings', 'products', 'presentations', 'customers', 'receivables', 'members', 'registers', 'bank_accounts', 'open_sessions'] as const
const LIST_ENTITIES = ['products', 'presentations', 'customers', 'receivables', 'members', 'registers', 'bank_accounts'] as const

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Revisa que la respuesta tenga la forma esperada antes de guardarla. */
export function parseSnapshot(input: unknown): OfflineSnapshot {
  let raw = input
  if (!isObj(raw) || typeof raw.generated_at !== 'string') throw new Error('Descarga incompleta')
  if (!isObj(raw.device) || typeof raw.device.id !== 'string') throw new Error('Descarga incompleta: equipo')
  if (!isObj(raw.store) || typeof raw.store.id !== 'string') throw new Error('Descarga incompleta: tienda')
  if (!isObj(raw.settings)) throw new Error('Descarga incompleta: configuración')
  for (const k of LIST_ENTITIES) if (!Array.isArray(raw[k])) throw new Error(`Descarga incompleta: ${k}`)
  // Agregado después: una copia guardada por una versión anterior puede no traerlo.
  if (!Array.isArray(raw.open_sessions)) raw = { ...raw, open_sessions: [] }
  return raw as unknown as OfflineSnapshot
}

export interface SnapshotSummary {
  storeId: string
  downloadedAt: string
  series: string | null
  registerName: string | null
  lastNumber: number
  products: number
  customers: number
  members: number
  receivables: number
}

export function summarize(s: OfflineSnapshot, downloadedAt: string): SnapshotSummary {
  return {
    storeId: s.store.id,
    downloadedAt,
    series: s.device.invoice_series,
    registerName: s.registers.find((r) => r.id === s.device.register_id)?.name ?? null,
    lastNumber: Number(s.device.last_number) || 0,
    products: s.products.length,
    customers: s.customers.length,
    members: s.members.length,
    receivables: s.receivables.length,
  }
}

export function isStale(downloadedAt: string | null, now = Date.now()): boolean {
  if (!downloadedAt) return true
  const t = Date.parse(downloadedAt)
  return Number.isNaN(t) || now - t > STALE_AFTER_MS
}

// ---------------------------------------------------------------- SQLite

export async function saveSnapshot(s: OfflineSnapshot): Promise<string> {
  const db = await getLocalDb()
  const at = new Date().toISOString()
  if (!db) return at
  // Una sola instrucción: o se guarda todo, o nada (no queda una copia a medias).
  const values = ENTITIES.map((_, i) => `($${i * 3 + 1}, $${i * 3 + 2}, $${i * 3 + 3})`).join(', ')
  const args = ENTITIES.flatMap((e) => [e, JSON.stringify(e === 'device' ? { ...s.device, generated_at: s.generated_at } : s[e]), at])
  await db.execute(
    `INSERT INTO datos_descargados (entidad, datos, descargado) VALUES ${values}
     ON CONFLICT(entidad) DO UPDATE SET datos = excluded.datos, descargado = excluded.descargado`,
    args,
  )
  return at
}

export async function loadSnapshot(): Promise<{ snapshot: OfflineSnapshot; downloadedAt: string } | null> {
  const db = await getLocalDb()
  if (!db) return null
  const rows = await db.select<Array<{ entidad: string; datos: string; descargado: string }>>('SELECT entidad, datos, descargado FROM datos_descargados')
  if (rows.length === 0) return null
  const obj: Record<string, unknown> = {}
  let at = ''
  for (const r of rows) {
    try { obj[r.entidad] = JSON.parse(r.datos) } catch { return null }
    if (r.entidad === 'device') at = r.descargado
  }
  const dev = obj.device as { generated_at?: string } | undefined
  try {
    return { snapshot: parseSnapshot({ ...obj, generated_at: dev?.generated_at ?? at }), downloadedAt: at }
  } catch {
    return null
  }
}

export async function clearSnapshot(): Promise<void> {
  const db = await getLocalDb()
  await db?.execute('DELETE FROM datos_descargados')
}

// ---------------------------------------------------------------- Estado y sincronización

export type SyncStatus = 'idle' | 'downloading' | 'ok' | 'error' | 'no-device' | 'offline'
export interface SyncState { status: SyncStatus; summary: SnapshotSummary | null; error: string | null }

let state: SyncState = { status: 'idle', summary: null, error: null }
/** Copia completa en memoria (para vender sin internet sin leer el disco a cada búsqueda). */
let snapshot: OfflineSnapshot | null = null
export const getSnapshot = (storeId: string): OfflineSnapshot | null => (snapshot?.store.id === storeId ? snapshot : null)
export const getAnySnapshot = (): OfflineSnapshot | null => snapshot
const listeners = new Set<() => void>()
function set(patch: Partial<SyncState>) {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const getSyncState = () => state
export const useOfflineData = () => useSyncExternalStore(subscribe, () => state, () => state)

let running: Promise<void> | null = null

/** Descarga y guarda los datos de la tienda. Nunca lanza: el resultado queda en el estado. */
export function refreshSnapshot(storeId: string): Promise<void> {
  if (!isDesktop()) return Promise.resolve()
  running ??= doRefresh(storeId).finally(() => { running = null })
  return running
}

async function doRefresh(storeId: string): Promise<void> {
  const device = getDevice()
  if (!device || device.storeId !== storeId) {
    set({ status: 'no-device', error: null })
    return
  }
  if (getConnectionState() === 'offline') {
    set({ status: 'offline', error: null })
    return
  }
  set({ status: 'downloading', error: null })
  try {
    const { data, error } = await getSupabase().rpc('device_snapshot', { p_store_id: storeId, p_device_token: device.token })
    if (error) throw error
    const snap = parseSnapshot(data)
    if (snap.store.id !== storeId) throw new Error('La descarga no corresponde a esta tienda')
    const at = await saveSnapshot(snap)
    snapshot = snap
    set({ status: 'ok', summary: summarize(snap, at), error: null })
  } catch (e) {
    // Equipo retirado: se borra la copia local por seguridad.
    if (isObj(e) && e.hint === 'DEVICE') {
      await clearSnapshot().catch(() => undefined)
      snapshot = null
      set({ status: 'no-device', summary: null, error: 'Este equipo fue retirado. Un administrador debe volver a activarlo.' })
      return
    }
    set({ status: 'error', error: toUserMessage(e) })
  }
}

/** Lee lo guardado en la computadora (para mostrarlo aunque no haya internet). */
export async function loadLocalSummary(storeId: string): Promise<void> {
  if (!isDesktop()) return
  const local = await loadSnapshot().catch(() => null)
  if (local && local.snapshot.store.id === storeId) {
    if (snapshot?.store.id !== storeId) snapshot = local.snapshot
    if (state.summary?.storeId !== storeId) set({ summary: summarize(local.snapshot, local.downloadedAt) })
  }
}

/** Empieza a mantener los datos al día. Devuelve la función para detenerlo. */
export function startOfflineSync(storeId: string): () => void {
  if (!isDesktop()) return () => undefined
  if (state.summary && state.summary.storeId !== storeId) set({ summary: null, status: 'idle', error: null })
  void loadLocalSummary(storeId).then(() => refreshSnapshot(storeId))
  const timer = window.setInterval(() => void refreshSnapshot(storeId), REFRESH_EVERY_MS)
  const off = onConnectionChange((c) => {
    if (c === 'online') void refreshSnapshot(storeId)
    else if (c === 'offline' && state.status !== 'no-device') set({ status: 'offline' })
  })
  return () => { window.clearInterval(timer); off() }
}

/** Para pruebas. */
export function _resetOfflineData() {
  state = { status: 'idle', summary: null, error: null }
  snapshot = null
  running = null
  listeners.clear()
}

/** Para pruebas. */
export function _setSnapshot(s: OfflineSnapshot | null) { snapshot = s }

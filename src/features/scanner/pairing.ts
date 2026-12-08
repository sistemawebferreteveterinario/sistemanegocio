/**
 * Recordar la conexión teléfono ↔ computadora en cada equipo, para que al
 * entrar al sistema se vuelvan a conectar solos (sin leer el QR otra vez).
 *
 * Solo se guarda en el propio equipo: el código de enlace (6 letras) y el
 * nombre de la computadora. No es un secreto: el canal solo lo abren usuarios
 * activos del mismo negocio (verificado en la base de datos).
 */
import { newLinkCode } from './link'

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const ls = (): Store | null => { try { return globalThis.localStorage ?? null } catch { return null } }
const CODE_RE = /^[A-Z2-9]{6}$/

const keys = {
  id: 'lector:equipo',
  hostCode: (store: string) => `lector:pc:${store}`,
  hostAuto: (store: string) => `lector:pc-auto:${store}`,
  guest: (store: string) => `lector:tel:${store}`,
}

/** Identificador fijo de este teléfono (la computadora lo reconoce al volver). */
export function deviceLinkId(s: Store | null = ls()): string {
  const saved = s?.getItem(keys.id)
  if (saved && /^[0-9a-f-]{36}$/.test(saved)) return saved
  const id = crypto.randomUUID()
  s?.setItem(keys.id, id)
  return id
}

// --- Computadora -------------------------------------------------------------
/** Código de enlace fijo de esta computadora; con renew se cambia por uno nuevo. */
export function hostLinkCode(storeId: string, opts: { renew?: boolean } = {}, s: Store | null = ls()): string {
  const saved = s?.getItem(keys.hostCode(storeId))
  if (!opts.renew && saved && CODE_RE.test(saved)) return saved
  const code = newLinkCode()
  s?.setItem(keys.hostCode(storeId), code)
  return code
}
/** ¿Ya se conectó un teléfono alguna vez a esta computadora? */
export const hostWasPaired = (storeId: string, s: Store | null = ls()) => CODE_RE.test(s?.getItem(keys.hostCode(storeId)) ?? '')
/** Recibir de los teléfonos automáticamente al entrar (encendido salvo que se apague). */
export const hostAuto = (storeId: string, s: Store | null = ls()) => s?.getItem(keys.hostAuto(storeId)) !== '0'
export const setHostAuto = (storeId: string, on: boolean, s: Store | null = ls()) => s?.setItem(keys.hostAuto(storeId), on ? '1' : '0')

// --- Teléfono ----------------------------------------------------------------
export interface SavedLink { code: string; hostName: string; auto: boolean }

export function savedGuestLink(storeId: string, s: Store | null = ls()): SavedLink | null {
  try {
    const v = JSON.parse(s?.getItem(keys.guest(storeId)) ?? 'null') as Partial<SavedLink> | null
    if (!v || typeof v.code !== 'string' || !CODE_RE.test(v.code)) return null
    return { code: v.code, hostName: typeof v.hostName === 'string' ? v.hostName.slice(0, 60) : 'Computadora', auto: v.auto !== false }
  } catch { return null }
}
export function saveGuestLink(storeId: string, link: SavedLink, s: Store | null = ls()) {
  s?.setItem(keys.guest(storeId), JSON.stringify(link))
}
export function setGuestAuto(storeId: string, auto: boolean, s: Store | null = ls()) {
  const cur = savedGuestLink(storeId, s)
  if (cur) saveGuestLink(storeId, { ...cur, auto }, s)
}
export const forgetGuestLink = (storeId: string, s: Store | null = ls()) => s?.removeItem(keys.guest(storeId))

/** Espera antes de reintentar (5 s, 10 s, 20 s, 30 s y luego cada minuto); null = dejar de intentar. */
export function retryDelay(attempt: number): number | null {
  if (attempt >= 40) return null
  return [5_000, 10_000, 20_000, 30_000][attempt] ?? 60_000
}

/**
 * Fase 6 — Ingreso con código sin internet.
 *
 * Cuando alguien entra CON internet con su código en este equipo, se guarda aquí
 * un verificador del código (PBKDF2-SHA256 con sal aleatoria; nunca el código)
 * y su nombre. Si después se va el internet, esa persona puede entrar con el
 * mismo código para trabajar con la copia local (vender, caja, abonos).
 *
 * Límites (a propósito):
 *  * Solo personas que ya entraron con internet en esta computadora, y hace
 *    menos de {@link MAX_AGE_DAYS} días.
 *  * 5 errores seguidos bloquean 5 minutos; 10 borran el verificador (deberá
 *    entrar con internet).
 *  * Esta sesión no tiene acceso a la nube. Al volver el internet se cambia por
 *    una sesión real con el mismo código (que solo se guarda en memoria); si el
 *    código cambió o el usuario fue desactivado, se cierra.
 *  * La nube vuelve a validar todo lo que se envía (permisos, caja, saldo).
 */
import { isDesktop } from './platform'
import { loadContext } from './contextCache'

export const MAX_AGE_DAYS = 30
export const LOCK_AFTER = 5
export const WIPE_AFTER = 10
export const LOCK_MINUTES = 5
const ITERATIONS = 310_000

export interface OfflineProfile {
  member_id: string
  user_id: string
  full_name: string
  is_admin: boolean
  is_owner: boolean
}

interface Verifier extends OfflineProfile {
  salt: string
  hash: string
  iterations: number
  saved_at: string
  failed: number
  locked_until: string | null
}

type Store = Record<string, Verifier>

const credKey = (storeId: string) => `pos.offauth.${storeId}`
const SESSION_KEY = 'pos.offsession'

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

async function derive(pin: string, memberId: string, salt: Uint8Array, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(`${memberId}:${pin}`), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, key, 256)
  return b64(bits)
}

/** Comparación sin atajos (mismo tiempo aunque difiera el primer carácter). */
function same(a: string, b: string) {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

function read(storeId: string): Store {
  try {
    const raw = window.localStorage.getItem(credKey(storeId))
    const v = raw ? (JSON.parse(raw) as unknown) : null
    return v && typeof v === 'object' ? (v as Store) : {}
  } catch {
    return {}
  }
}

function write(storeId: string, s: Store) {
  if (Object.keys(s).length === 0) window.localStorage.removeItem(credKey(storeId))
  else window.localStorage.setItem(credKey(storeId), JSON.stringify(s))
}

const expired = (v: Verifier, now = Date.now()) => now - new Date(v.saved_at).getTime() > MAX_AGE_DAYS * 86_400_000

/** Tras entrar con internet: guarda (o renueva) el verificador del código. */
export async function rememberPin(storeId: string, p: OfflineProfile, pin: string): Promise<void> {
  if (!isDesktop() || !/^\d{4}$/.test(pin)) return
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const hash = await derive(pin, p.member_id, salt, ITERATIONS)
  const s = read(storeId)
  s[p.member_id] = { ...p, salt: b64(salt), hash, iterations: ITERATIONS, saved_at: new Date().toISOString(), failed: 0, locked_until: null }
  write(storeId, s)
}

/** Quita el verificador de una persona (usuario desactivado, bloqueado o sin código en la nube). */
export function forgetPin(storeId: string, memberId: string) {
  const s = read(storeId)
  if (!(memberId in s)) return
  delete s[memberId]
  write(storeId, s)
}

/** Con la lista de la nube: borra a quien ya no está, no tiene código o está bloqueado. */
export function pruneOfflinePins(storeId: string, profiles: Array<{ member_id: string; has_pin: boolean; locked_until: string | null }>) {
  const s = read(storeId)
  const ok = new Map(profiles.map((p) => [p.member_id, p.has_pin && !p.locked_until]))
  let changed = false
  for (const id of Object.keys(s)) {
    if (!ok.get(id)) { delete s[id]; changed = true }
  }
  if (changed) write(storeId, s)
}

/** Borra todos los verificadores (equipo retirado). */
export function forgetAllPins(storeId: string) {
  window.localStorage.removeItem(credKey(storeId))
}

/** Personas que pueden entrar sin internet en esta computadora. */
export function offlineProfiles(storeId: string): Array<OfflineProfile & { locked_until: string | null }> {
  if (!isDesktop()) return []
  const now = Date.now()
  return Object.values(read(storeId))
    .filter((v) => !expired(v, now) && loadContext(v.user_id))
    .map((v) => ({ member_id: v.member_id, user_id: v.user_id, full_name: v.full_name, is_admin: v.is_admin, is_owner: v.is_owner,
      locked_until: v.locked_until && new Date(v.locked_until).getTime() > now ? v.locked_until : null }))
    .sort((a, b) => Number(b.is_owner) - Number(a.is_owner) || Number(b.is_admin) - Number(a.is_admin) || a.full_name.localeCompare(b.full_name))
}

export class OfflinePinError extends Error {
  readonly code: 'WRONG_PIN' | 'LOCKED' | 'WIPED' | 'UNKNOWN'
  readonly attemptsLeft: number | null
  readonly lockedUntil: string | null
  constructor(message: string, code: OfflinePinError['code'], attemptsLeft: number | null = null, lockedUntil: string | null = null) {
    super(message)
    this.code = code
    this.attemptsLeft = attemptsLeft
    this.lockedUntil = lockedUntil
  }
}

// --- Sesión sin internet -----------------------------------------------------

export interface OfflineSession {
  user_id: string
  member_id: string
  store_id: string
  started_at: string
}

/** El código solo vive en memoria mientras dura la sesión: sirve para pasar a sesión real al volver el internet. */
let heldPin: { memberId: string; pin: string } | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())

/** Verifica el código en esta computadora y abre la sesión sin internet. */
export async function offlinePinLogin(storeId: string, memberId: string, pin: string): Promise<OfflineSession> {
  const s = read(storeId)
  const v = s[memberId]
  if (!v || expired(v) || !loadContext(v.user_id)) {
    throw new OfflinePinError('Este usuario no puede entrar sin internet en esta computadora.', 'UNKNOWN')
  }
  if (v.locked_until && new Date(v.locked_until).getTime() > Date.now()) {
    throw new OfflinePinError('Demasiados intentos.', 'LOCKED', null, v.locked_until)
  }
  const ok = same(await derive(pin, memberId, unb64(v.salt), v.iterations), v.hash)
  // Se relee: otro intento pudo cambiar el contador mientras se calculaba.
  const cur = read(storeId)
  const rec = cur[memberId]
  if (!rec) throw new OfflinePinError('Este usuario no puede entrar sin internet en esta computadora.', 'UNKNOWN')
  if (!ok) {
    rec.failed += 1
    if (rec.failed >= WIPE_AFTER) {
      delete cur[memberId]
      write(storeId, cur)
      throw new OfflinePinError('Demasiados intentos. Este usuario deberá entrar con internet.', 'WIPED')
    }
    if (rec.failed % LOCK_AFTER === 0) {
      rec.locked_until = new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString()
      write(storeId, cur)
      throw new OfflinePinError('Demasiados intentos.', 'LOCKED', null, rec.locked_until)
    }
    write(storeId, cur)
    throw new OfflinePinError('Código incorrecto.', 'WRONG_PIN', LOCK_AFTER - (rec.failed % LOCK_AFTER))
  }
  rec.failed = 0
  rec.locked_until = null
  write(storeId, cur)
  const session: OfflineSession = { user_id: v.user_id, member_id: memberId, store_id: storeId, started_at: new Date().toISOString() }
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  heldPin = { memberId, pin }
  notify()
  return session
}

export function getOfflineSessionRaw(): string | null {
  return isDesktop() ? window.localStorage.getItem(SESSION_KEY) : null
}

export function parseOfflineSession(raw: string | null): OfflineSession | null {
  if (!raw) return null
  try {
    const v = JSON.parse(raw) as Partial<OfflineSession>
    if (typeof v.user_id === 'string' && typeof v.member_id === 'string' && typeof v.store_id === 'string' && typeof v.started_at === 'string') {
      return v as OfflineSession
    }
  } catch { /* valor dañado */ }
  return null
}

export function endOfflineSession() {
  heldPin = null
  if (window.localStorage.getItem(SESSION_KEY) === null) return
  window.localStorage.removeItem(SESSION_KEY)
  notify()
}

/** Código de la sesión sin internet (si esta ventana lo tiene), para pasar a sesión real. */
export function heldPinFor(memberId: string): string | null {
  return heldPin?.memberId === memberId ? heldPin.pin : null
}

export function onOfflineSessionChange(l: () => void): () => void {
  listeners.add(l)
  const onStorage = (e: StorageEvent) => { if (e.key === SESSION_KEY) l() }
  window.addEventListener('storage', onStorage)
  return () => { listeners.delete(l); window.removeEventListener('storage', onStorage) }
}

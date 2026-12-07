/**
 * Contexto común del trabajo sin internet: quién trabaja, si la tienda está
 * trabajando con la copia local y la copia misma.
 */
import { AppError } from '@/lib/errors'
import { isDesktop } from './platform'
import { getConnectionState } from './connection'
import { getAnySnapshot, getSnapshot, type OfflineSnapshot } from './offlineData'

/** Persona con sesión (la que vende o cobra). La fija AuthProvider. */
let actor: { userId: string; name: string } | null = null
export function setOfflineActor(a: { userId: string; name: string } | null) { actor = a }
export function getOfflineActor() { return actor }
export function requireActor() {
  if (!actor) throw new AppError('Sesión no válida.')
  return actor
}

/** ¿Esta tienda trabaja ahora con la copia local? */
export function offlineSelling(storeId: string): boolean {
  return isDesktop() && getConnectionState() === 'offline' && !!getSnapshot(storeId)
}

/** Tienda que trabaja sin internet en esta computadora (para consultas que no reciben la tienda). */
export function offlineStoreId(): string | null {
  if (!isDesktop() || getConnectionState() !== 'offline') return null
  return getAnySnapshot()?.store.id ?? null
}

export function requireSnapshot(storeId: string): OfflineSnapshot {
  const s = getSnapshot(storeId)
  if (!s) throw new AppError('Sin internet y sin datos descargados en esta computadora.')
  return s
}

export function requireSeries(s: OfflineSnapshot): string {
  if (!s.device.invoice_series) {
    throw new AppError('Este equipo no tiene serie. Un administrador debe asignarla en Usuarios → Equipos autorizados (con internet).')
  }
  return s.device.invoice_series
}

export const needsInternet = (what: string) => new AppError(`Sin internet no se puede ${what}. Se podrá cuando vuelva la conexión.`)

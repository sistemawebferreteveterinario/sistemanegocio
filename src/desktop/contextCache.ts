/**
 * Permisos y tiendas del usuario guardados en esta computadora, para seguir
 * trabajando si se va el internet (y en las ventanas de impresión, que cargan
 * la aplicación de nuevo). Solo en el programa de escritorio.
 * No contiene contraseñas ni códigos: es lo mismo que la aplicación ya muestra.
 */
import { myContextSchema, type MyContext } from '@/types/domain'
import { isDesktop } from './platform'
import { getConnectionState } from './connection'

const key = (userId: string) => `pos.ctx.${userId}`

export function saveContext(userId: string, ctx: MyContext) {
  if (!isDesktop()) return
  window.localStorage.setItem(key(userId), JSON.stringify(ctx))
}

export function loadContext(userId: string): MyContext | null {
  if (!isDesktop()) return null
  try {
    const raw = window.localStorage.getItem(key(userId))
    const parsed = raw ? myContextSchema.safeParse(JSON.parse(raw)) : null
    return parsed?.success ? parsed.data : null
  } catch {
    return null
  }
}

/** ¿El error es por falta de conexión (y no una negativa del servidor)? */
export function isNetworkError(e: unknown): boolean {
  if (getConnectionState() === 'offline') return true
  const msg = String((e as { message?: string } | null)?.message ?? e ?? '')
  return e instanceof TypeError || /failed to fetch|networkerror|network request failed|load failed|fetch/i.test(msg)
}

/** Con internet, la respuesta de la nube; sin internet, lo último guardado. */
export async function contextWithFallback(userId: string, fetcher: () => Promise<MyContext>): Promise<MyContext> {
  try {
    const ctx = await fetcher()
    saveContext(userId, ctx)
    return ctx
  } catch (e) {
    const cached = isNetworkError(e) ? loadContext(userId) : null
    if (cached) return cached
    throw e
  }
}

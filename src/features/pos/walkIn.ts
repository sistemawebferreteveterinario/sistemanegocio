/**
 * Cliente ocasional: solo un nombre para el ticket, sin registrarlo en Clientes.
 * El servidor vuelve a limpiar y validar (private.customer_label).
 */
export const WALK_IN_MIN = 2
export const WALK_IN_MAX = 80

/** Limpia el nombre como lo hará el servidor; null si no es válido. */
export function cleanWalkIn(name: string): string | null {
  const v = name.replace(/[\s\p{Cc}]+/gu, ' ').trim()
  return v.length >= WALK_IN_MIN && v.length <= WALK_IN_MAX ? v : null
}


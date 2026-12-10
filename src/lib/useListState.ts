import { useEffect, useState } from 'react'

const PREFIX = 'lista:'

/**
 * Como useState, pero lo recuerda mientras la pestaña o el programa sigan
 * abiertos: al entrar a un detalle y volver, la lista conserva búsqueda,
 * filtros, pestaña y página (y así el navegador vuelve a la misma fila).
 */
export function useListState<T>(key: string, initial: T | (() => T), revive?: (stored: T) => T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = sessionStorage.getItem(PREFIX + key)
      if (raw !== null) {
        const v = JSON.parse(raw) as T
        return revive ? revive(v) : v
      }
    } catch { /* sin almacenamiento: valor inicial */ }
    return typeof initial === 'function' ? (initial as () => T)() : initial
  })
  useEffect(() => {
    try { sessionStorage.setItem(PREFIX + key, JSON.stringify(value)) } catch { /* lleno o bloqueado */ }
  }, [key, value])
  return [value, setValue] as const
}

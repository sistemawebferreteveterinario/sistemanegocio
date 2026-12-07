import { createContext, useContext, useEffect, useRef } from 'react'

export interface ScanEvent {
  code: string
  /** Campo donde estaba el cursor al escanear (ya restaurado a su valor anterior). */
  field: HTMLInputElement | HTMLTextAreaElement | null
  /** Lo que el campo tenía escrito antes del escaneo (para «3*» = cantidad). */
  before: string
}

/** Devuelve true si la pantalla atendió el escaneo. */
export type ScanHandler = (e: ScanEvent) => boolean | void

export interface ScannerApi {
  register: (h: { current: ScanHandler }) => () => void
}

export const ScannerContext = createContext<ScannerApi | null>(null)

/**
 * Una pantalla toma los escaneos mientras está abierta (punto de venta,
 * compras). Sin pantalla que los tome, se abre la consulta de producto.
 */
export function useScanHandler(handler: ScanHandler) {
  const api = useContext(ScannerContext)
  const ref = useRef(handler)
  useEffect(() => { ref.current = handler })
  useEffect(() => api?.register(ref), [api])
}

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
  /**
   * Entrega un código que no vino del teclado (cámara del teléfono o teléfono
   * conectado): hace exactamente lo mismo que una lectura del lector USB.
   * `field` = campo donde estaba el cursor al abrir la cámara.
   */
  inject: (code: string, field?: HTMLInputElement | HTMLTextAreaElement | null) => void
  /** ¿Hay una pantalla tomando los escaneos (venta, compra)? Allí la cámara lee uno tras otro. */
  handled: () => boolean
}

/** API del lector (para los botones de cámara y el teléfono conectado). */
export function useScanner(): ScannerApi | null {
  return useContext(ScannerContext)
}

/**
 * Casilla de código de barras donde está el cursor (p. ej. «Código / QR» de la
 * lista de productos), o null. El teléfono conectado escribe ahí lo que escanea.
 */
export function focusedBarcodeField(doc: Document = document): HTMLInputElement | HTMLTextAreaElement | null {
  const a = doc.activeElement
  if (!(a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement)) return null
  if (a.dataset.barcodeField === undefined || a.disabled || a.readOnly) return null
  return a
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

/**
 * ¿Corre dentro del programa de escritorio (Tauri)?
 * En el navegador siempre es false y nada de la carpeta «desktop» se activa.
 */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

/** Versión del programa (la misma de package.json). */
export const APP_VERSION: string = import.meta.env.VITE_APP_VERSION ?? ''

/**
 * ¿Es la ventana principal del programa? (las de imprimir se llaman «imprimir-*»).
 * En el navegador siempre es true.
 */
export function isMainWindow(): boolean {
  if (!isDesktop()) return true
  const meta = (window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__?.metadata
  const label = meta?.currentWindow?.label
  return !label || !label.startsWith('imprimir-')
}

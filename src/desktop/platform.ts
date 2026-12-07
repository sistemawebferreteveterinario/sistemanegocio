/**
 * ¿Corre dentro del programa de escritorio (Tauri)?
 * En el navegador siempre es false y nada de la carpeta «desktop» se activa.
 */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

/**
 * ¿Es la app de Android? (el mismo programa, compilado para teléfonos y tablets).
 * Allí no hay ventanas aparte ni cuadro de impresión.
 */
export function isAndroid(): boolean {
  return isDesktop() && typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)
}

/** ¿Se puede usar el cuadro de impresión (window.print)? No en la app de Android. */
export function canPrintDialog(): boolean {
  return !isAndroid()
}

/** Verbo de los botones de imprimir: en Android el documento solo se muestra. */
export function printVerb(): 'Imprimir' | 'Ver' {
  return canPrintDialog() ? 'Imprimir' : 'Ver'
}

/** Cómo llamar al programa en los textos. */
export function appKindLabel(): string {
  return isAndroid() ? 'App Android' : 'Programa de escritorio'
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

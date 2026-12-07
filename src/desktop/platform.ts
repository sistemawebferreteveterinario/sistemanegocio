/**
 * ¿Corre dentro del programa de escritorio (Tauri)?
 * En el navegador siempre es false y nada de la carpeta «desktop» se activa.
 */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

/** Versión del programa (la misma de package.json). */
export const APP_VERSION: string = import.meta.env.VITE_APP_VERSION ?? ''

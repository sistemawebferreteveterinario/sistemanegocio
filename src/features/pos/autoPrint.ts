/**
 * Imprimir el ticket automáticamente al cobrar. Es una preferencia de ESTE equipo
 * (la impresora está conectada a una computadora concreta), por eso se guarda localmente.
 */
const KEY = 'pos.autoprint'

export function getAutoPrint(): boolean {
  try { return localStorage.getItem(KEY) === '1' } catch { return false }
}

export function setAutoPrint(on: boolean) {
  try { if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY) } catch { /* sin almacenamiento: no se recuerda */ }
}

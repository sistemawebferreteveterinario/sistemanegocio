/**
 * Cómo se escribe la unidad en cada línea del ticket (pedido del cliente: abreviada).
 *   «2 lb x C$ 18.00», «1 saco x C$ 1,700.00», «0.5 L x C$ 90.00».
 * Si la presentación lleva su contenido en el nombre («Saco 100 lb»), se muestra
 * junto al producto para que se sepa qué saco fue.
 * Ventas anteriores al cambio (sin símbolo guardado): como antes, con el nombre.
 */
export interface TicketUnitInput { unit_name: string; unit_symbol?: string | null }

export function ticketUnit(i: TicketUnitInput): { qtySuffix: string; detail: string | null } {
  const sym = i.unit_symbol?.trim()
  if (!sym) return { qtySuffix: i.unit_name, detail: null }
  // «½ lb» después de la cantidad se leería «1 ½ lb» (1.5): va entre paréntesis.
  const qtySuffix = /^[\d½¼¾⅓⅔.,]/.test(sym) ? `(${sym})` : sym
  const detail = /\d/.test(i.unit_name) && i.unit_name.trim() !== sym ? i.unit_name : null
  return { qtySuffix, detail }
}

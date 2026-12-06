import { parseDecimal } from '@/lib/numbers'
import { exactLineTotal, solveForAmount, type AmountSolution } from '@/lib/amountMath'

export interface LineInput { quantity: string; unitCost: string; factor: number; allowsFraction: boolean }

const num = (s: string) => {
  const n = parseDecimal(s)
  return n === null || Number.isNaN(n) ? null : n
}

/** Importe de una línea (cantidad × costo por presentación), redondeado a centavos como en la BD. */
export function lineTotal(l: LineInput): number {
  const q = num(l.quantity)
  const c = num(l.unitCost)
  if (q === null || c === null || q < 0 || c < 0) return 0
  return exactLineTotal(q, c)
}

/**
 * Modo «por total de la factura»: con la cantidad y el total de la línea
 * calcula el costo unitario (4 decimales, lo que acepta el servidor) que
 * reproduce ese total. Si no se logra exacto, `exact` es false y `total`
 * trae el importe más cercano posible.
 */
export function costFromInvoiceTotal(quantity: string, invoiceTotal: string): AmountSolution | null {
  const q = num(quantity)
  const t = num(invoiceTotal)
  if (q === null || t === null || !(q > 0) || !(t > 0)) return null
  if (Math.round(q * 1e4) / 1e4 !== q || Math.round(t * 100) / 100 !== t) return null
  return solveForAmount(t, q)
}

/** Texto del costo para guardarlo en la línea (sin ceros sobrantes). */
export const costText = (s: AmountSolution | null) => (s ? String(s.value) : '')

/** Costo por unidad base (p. ej. por libra cuando se compra por quintal). */
export function baseUnitCost(l: LineInput): number | null {
  const c = num(l.unitCost)
  if (c === null || l.factor <= 0) return null
  return Math.round((c / l.factor) * 1e6) / 1e6
}

/** Mensaje de error de la línea o null si es válida. */
export function lineError(l: LineInput): string | null {
  const q = num(l.quantity)
  const c = num(l.unitCost)
  if (q === null || !(q > 0)) return 'Cantidad no válida.'
  if (Math.round(q * 1e4) / 1e4 !== q) return 'Máximo 4 decimales en la cantidad.'
  if (!l.allowsFraction && !Number.isInteger(q)) return 'Esta presentación no admite fracciones.'
  if (c === null || c < 0) return 'Costo no válido.'
  if (Math.round(c * 1e4) / 1e4 !== c) return 'Máximo 4 decimales en el costo.'
  return null
}

export const purchaseTotal = (lines: LineInput[]) => Math.round(lines.reduce((a, l) => a + lineTotal(l), 0) * 100) / 100

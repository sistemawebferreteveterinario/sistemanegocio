import { parseDecimal } from '@/lib/numbers'

export interface LineInput { quantity: string; unitCost: string; factor: number; allowsFraction: boolean }

const num = (s: string) => {
  const n = parseDecimal(s)
  return n === null || Number.isNaN(n) ? null : n
}

/** Importe de una línea (cantidad × costo por presentación), redondeado a centavos como en la BD. */
export function lineTotal(l: LineInput): number {
  const q = num(l.quantity)
  const c = num(l.unitCost)
  if (q === null || c === null) return 0
  return Math.round(q * c * 100) / 100
}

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

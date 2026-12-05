/** Convierte el texto de un campo numérico en número; acepta coma decimal. Vacío → null. */
export function parseDecimal(value: string): number | null {
  const v = value.trim().replace(/\s/g, '').replace(',', '.')
  if (v === '') return null
  if (!/^-?\d+(\.\d+)?$/.test(v)) return Number.NaN
  return Number(v)
}

/** Número válido ≥ 0 con hasta `decimals` decimales. */
export function isValidAmount(n: number | null, decimals: number): n is number {
  if (n === null || Number.isNaN(n) || n < 0) return false
  const f = 10 ** decimals
  return Math.abs(Math.round(n * f) - n * f) < 1e-6
}

export function newOpId(): string {
  return crypto.randomUUID()
}

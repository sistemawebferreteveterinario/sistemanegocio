/**
 * Cálculos de «vender por monto» y «comprar por total de factura».
 *
 * Se trabaja con enteros (BigInt) para reproducir exactamente el redondeo de
 * PostgreSQL: importe = round(cantidad × precio, 2), con la cantidad y el
 * precio/costo de hasta 4 decimales. Así el total que muestra la pantalla es
 * el mismo que guardará el servidor.
 */

const SCALE = 10_000n // 4 decimales
const HALF = 500_000n // medio centavo en escala 1e-8
const CENT = 1_000_000n // 1 centavo en escala 1e-8

const toScaled = (n: number) => BigInt(Math.round(n * 10_000))

/** round(a × b, 2) con a y b de hasta 4 decimales, igual que la base de datos (valores ≥ 0). */
export function exactLineTotal(a: number, b: number): number {
  const p = toScaled(a) * toScaled(b)
  return Number((p + HALF) / CENT) / 100
}

export interface AmountSolution {
  /** Valor buscado (cantidad o costo) con 4 decimales. */
  value: number
  /** Importe que resulta con ese valor. */
  total: number
  /** true si el importe es exactamente el monto pedido. */
  exact: boolean
}

/**
 * Busca un valor de hasta 4 decimales tal que round(valor × factor, 2) = monto.
 * - En ventas: factor = precio, valor = cantidad.
 * - En compras: factor = cantidad, valor = costo unitario.
 * Si ningún valor da el monto exacto, devuelve el que más se acerca
 * (en empate, el de menor importe). Devuelve null si los datos no sirven.
 */
export function solveForAmount(amount: number, factor: number): AmountSolution | null {
  if (!Number.isFinite(amount) || !Number.isFinite(factor) || amount <= 0 || factor <= 0) return null
  const t = BigInt(Math.round(amount * 100)) // centavos
  const f = toScaled(factor)
  if (f <= 0n) return null
  // Buscamos x (en diezmilésimas) con  t·1e6 − 5e5 ≤ x·f < t·1e6 + 5e5
  const low = t * CENT - HALF
  const high = t * CENT + HALF
  const ceilDiv = (a: bigint, b: bigint) => (a <= 0n ? 0n : (a + b - 1n) / b)
  let lo = ceilDiv(low, f)
  if (lo < 1n) lo = 1n
  const hi = ceilDiv(high, f) - 1n
  const ideal = (t * CENT * 2n + f) / (2n * f) // t·1e6 / f redondeado
  const toNum = (x: bigint) => Number(x) / Number(SCALE)
  if (lo <= hi) {
    const x = ideal < lo ? lo : ideal > hi ? hi : ideal
    return { value: toNum(x), total: Number(t) / 100, exact: true }
  }
  // Sin solución exacta: el monto cae entre dos importes posibles.
  const below = hi >= 1n ? hi : null
  const above = lo
  const totalOf = (x: bigint) => Number((x * f + HALF) / CENT) / 100
  const target = Number(t) / 100
  let best = above
  if (below !== null && Math.abs(totalOf(below) - target) <= Math.abs(totalOf(above) - target)) best = below
  return { value: toNum(best), total: totalOf(best), exact: false }
}

const LB = /^(lb|lbs|libra|libras)$/i

export const isPoundSymbol = (symbol: string) => LB.test(symbol.trim())

/** «5 libras y 8.9 onzas» a partir de libras con decimales. */
export function poundsAndOunces(lbs: number): string {
  if (!(lbs > 0)) return '0 onzas'
  let whole = Math.floor(lbs + 1e-9)
  // Cantidades muy pequeñas: 2 decimales para no mostrar «0 onzas».
  const decimals = whole === 0 && lbs * 16 < 0.1 ? 2 : 1
  const f = 10 ** decimals
  let oz = Math.round((lbs - whole) * 16 * f) / f
  if (oz >= 16) { whole += 1; oz = 0 }
  const fmt = new Intl.NumberFormat('es-NI', { maximumFractionDigits: decimals })
  const parts: string[] = []
  if (whole > 0) parts.push(`${whole} ${whole === 1 ? 'libra' : 'libras'}`)
  if (oz > 0) parts.push(`${fmt.format(oz)} ${oz === 1 ? 'onza' : 'onzas'}`)
  return parts.length ? parts.join(' y ') : '0 onzas'
}

/** Si el texto de la cantidad empieza con «$» o «C$» (p. ej. «$100»), devuelve el monto escrito. */
export function amountShortcut(text: string): string | null {
  const m = /^\s*(?:c\s*)?\$\s*(.*)$/i.exec(text)
  return m ? (m[1] ?? '') : null
}

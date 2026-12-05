/**
 * Conversión de unidades en el cliente (solo para AYUDAS visuales).
 * La validación definitiva la hace PostgreSQL (public.unit_conversion_factor
 * y el trigger de product_units); esta función replica la misma lógica.
 */
export interface UnitLike {
  id: string
  ref_unit_id: string | null
  ref_factor: number | null
}

function root(units: Map<string, UnitLike>, id: string): { root: string; factor: number } | null {
  let current = units.get(id)
  let factor = 1
  for (let depth = 0; current && depth < 10; depth++) {
    if (!current.ref_unit_id || current.ref_factor === null) return { root: current.id, factor }
    factor *= Number(current.ref_factor)
    current = units.get(current.ref_unit_id)
  }
  return null
}

/** 1 `from` = X `to`. `null` si no comparten cadena de equivalencias. */
export function conversionFactor(units: readonly UnitLike[], from: string, to: string): number | null {
  if (from === to) return 1
  const map = new Map(units.map((u) => [u.id, u]))
  const a = root(map, from)
  const b = root(map, to)
  if (!a || !b || a.root !== b.root) return null
  return Math.round((a.factor / b.factor) * 1e6) / 1e6
}

/** Expresa una existencia en unidad base en otra presentación: 975 lb ÷ 100 = 9.75 qq. */
export function inPresentation(baseQty: number, factor: number): number {
  if (factor <= 0) return 0
  return Math.round((baseQty / factor) * 1e4) / 1e4
}

/**
 * Desglose legible: 1,130.5 lb con presentaciones [quintal 100, saco 50]
 * → "11 qq + 30.5 lb". Solo para mostrar; no altera datos.
 */
export function breakdown(
  baseQty: number,
  presentations: ReadonlyArray<{ factor: number; symbol: string }>,
  baseSymbol: string,
): string {
  if (baseQty <= 0) return `${fmt(baseQty)} ${baseSymbol}`
  const sorted = [...presentations].filter((p) => p.factor > 1).sort((x, y) => y.factor - x.factor)
  const biggest = sorted[0]
  if (!biggest) return `${fmt(baseQty)} ${baseSymbol}`
  const whole = Math.floor(baseQty / biggest.factor + 1e-9)
  const rest = Math.round((baseQty - whole * biggest.factor) * 1e4) / 1e4
  if (whole === 0) return `${fmt(baseQty)} ${baseSymbol}`
  return rest > 0 ? `${whole} ${biggest.symbol} + ${fmt(rest)} ${baseSymbol}` : `${whole} ${biggest.symbol}`
}

function fmt(n: number): string {
  return new Intl.NumberFormat('es-NI', { maximumFractionDigits: 4 }).format(n)
}

/** Precio por unidad base de una presentación (para comparar márgenes). */
export function pricePerBase(price: number, factor: number): number {
  return factor > 0 ? Math.round((price / factor) * 100) / 100 : 0
}

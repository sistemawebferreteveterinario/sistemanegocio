/**
 * Convertidor de medidas: largo, peso y líquidos.
 * Cada unidad guarda cuánto vale en la unidad base del grupo (metro, gramo, mililitro).
 * Valores exactos de las normas internacionales; la vara es la castellana (0,8359 m),
 * la que se usa en Nicaragua y Centroamérica.
 */
export type UnitGroup = 'length' | 'weight' | 'volume'

export interface Unit {
  id: string
  /** Nombre en singular y plural, como se dice en la tienda. */
  one: string
  many: string
  symbol: string
  /** Cuánto vale 1 de esta unidad en la unidad base del grupo. */
  factor: number
}

export interface Group { id: UnitGroup; label: string; hint: string; units: Unit[] }

export const VARA_M = 0.8359
const LB_G = 453.59237

export const GROUPS: Group[] = [
  {
    id: 'length', label: 'Largo', hint: 'Telas, cables, mangueras, tubos', units: [
      { id: 'm', one: 'metro', many: 'metros', symbol: 'm', factor: 1 },
      { id: 'yd', one: 'yarda', many: 'yardas', symbol: 'yd', factor: 0.9144 },
      { id: 'vara', one: 'vara', many: 'varas', symbol: 'vr', factor: VARA_M },
      { id: 'cm', one: 'centímetro', many: 'centímetros', symbol: 'cm', factor: 0.01 },
      { id: 'mm', one: 'milímetro', many: 'milímetros', symbol: 'mm', factor: 0.001 },
      { id: 'in', one: 'pulgada', many: 'pulgadas', symbol: 'pulg', factor: 0.0254 },
      { id: 'ft', one: 'pie', many: 'pies', symbol: 'pie', factor: 0.3048 },
      { id: 'km', one: 'kilómetro', many: 'kilómetros', symbol: 'km', factor: 1000 },
      { id: 'mi', one: 'milla', many: 'millas', symbol: 'mi', factor: 1609.344 },
    ],
  },
  {
    id: 'weight', label: 'Peso', hint: 'Alimento, semillas, clavos', units: [
      { id: 'lb', one: 'libra', many: 'libras', symbol: 'lb', factor: LB_G },
      { id: 'kg', one: 'kilo', many: 'kilos', symbol: 'kg', factor: 1000 },
      { id: 'oz', one: 'onza', many: 'onzas', symbol: 'oz', factor: LB_G / 16 },
      { id: 'g', one: 'gramo', many: 'gramos', symbol: 'g', factor: 1 },
      { id: 'arroba', one: 'arroba', many: 'arrobas', symbol: '@', factor: 25 * LB_G },
      { id: 'qq', one: 'quintal', many: 'quintales', symbol: 'qq', factor: 100 * LB_G },
      { id: 't', one: 'tonelada', many: 'toneladas', symbol: 't', factor: 1_000_000 },
    ],
  },
  {
    id: 'volume', label: 'Líquidos', hint: 'Medicinas, aceites, pinturas', units: [
      { id: 'l', one: 'litro', many: 'litros', symbol: 'L', factor: 1000 },
      { id: 'gal', one: 'galón', many: 'galones', symbol: 'gal', factor: 3785.411784 },
      { id: 'ml', one: 'mililitro', many: 'mililitros', symbol: 'ml', factor: 1 },
      { id: 'cc', one: 'centímetro cúbico (cc)', many: 'centímetros cúbicos (cc)', symbol: 'cc', factor: 1 },
      { id: 'floz', one: 'onza líquida', many: 'onzas líquidas', symbol: 'oz fl', factor: 29.5735295625 },
      { id: 'cuarto', one: 'cuarto de galón', many: 'cuartos de galón', symbol: 'qt', factor: 3785.411784 / 4 },
    ],
  },
]

export function findGroup(id: string): Group {
  return GROUPS.find((g) => g.id === id) ?? GROUPS[0]!
}

export function convert(value: number, from: Unit, to: Unit): number {
  return (value * from.factor) / to.factor
}

/** Nombre en singular o plural según la cantidad («1 yarda», «2 yardas», «0.5 yardas»). */
export function unitName(u: Unit, value: number): string {
  return Math.abs(value) === 1 ? u.one : u.many
}

/** Cantidad fácil de leer: más decimales solo cuando el número es pequeño. */
export function formatAmount(n: number): string {
  if (!Number.isFinite(n)) return '—'
  const a = Math.abs(n)
  if (a === 0) return '0'
  const decimals = a >= 1000 ? 2 : a >= 1 ? 3 : a >= 0.01 ? 4 : 6
  const r = Number(n.toFixed(decimals))
  if (r === 0) return n.toExponential(2).replace('e', ' × 10^')
  return new Intl.NumberFormat('es-NI', { minimumFractionDigits: 0, maximumFractionDigits: decimals }).format(r)
}

/** Rangos de fechas rápidos para reportes (fechas locales YYYY-MM-DD). */
export type RangeKey = 'today' | 'yesterday' | 'week' | 'month' | 'last_month' | 'year' | 'last_year' | 'custom'

export const RANGE_LABEL: Record<RangeKey, string> = {
  today: 'Hoy',
  yesterday: 'Ayer',
  week: 'Esta semana',
  month: 'Este mes',
  last_month: 'Mes anterior',
  year: 'Este año',
  last_year: 'Año pasado',
  custom: 'Otras fechas',
}

const toDate = (s: string) => new Date(`${s}T12:00:00Z`)
const fmt = (d: Date) => d.toISOString().slice(0, 10)
export const addDays = (s: string, n: number) => { const d = toDate(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d) }

/** Devuelve [desde, hasta] para un rango rápido a partir de «hoy» en la tienda. La semana empieza el lunes. */
export function rangeFor(key: Exclude<RangeKey, 'custom'>, today: string): { from: string; to: string } {
  switch (key) {
    case 'today': return { from: today, to: today }
    case 'yesterday': { const y = addDays(today, -1); return { from: y, to: y } }
    case 'week': { const dow = (toDate(today).getUTCDay() + 6) % 7; return { from: addDays(today, -dow), to: today } }
    case 'month': return { from: `${today.slice(0, 8)}01`, to: today }
    case 'last_month': {
      const first = `${today.slice(0, 8)}01`
      const end = addDays(first, -1)
      return { from: `${end.slice(0, 8)}01`, to: end }
    }
    case 'year': return { from: `${today.slice(0, 4)}-01-01`, to: today }
    case 'last_year': { const y = Number(today.slice(0, 4)) - 1; return { from: `${y}-01-01`, to: `${y}-12-31` } }
  }
}

/** Primera fecha que acepta el servidor. */
export const MIN_REPORT_DATE = '2000-01-01'

/** Valida un rango personalizado igual que el servidor (sin límite de duración). */
export function rangeError(from: string, to: string): string | null {
  if (!from || !to) return 'Elija las dos fechas.'
  if (from > to) return 'La fecha inicial es posterior a la final.'
  if (from < MIN_REPORT_DATE) return 'La fecha inicial debe ser del año 2000 en adelante.'
  return null
}

/** Días que abarca el rango (ambos extremos incluidos). */
export const rangeDays = (from: string, to: string) => Math.round((toDate(to).getTime() - toDate(from).getTime()) / 86_400_000) + 1

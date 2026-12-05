const moneyFormatters = new Map<string, Intl.NumberFormat>()

/** Formatea importes en córdobas (u otra moneda) con 2 decimales: C$ 1,840.00 */
export function formatMoney(value: number | string | null | undefined, symbol = 'C$'): string {
  const n = typeof value === 'string' ? Number(value) : value
  if (n === null || n === undefined || Number.isNaN(n)) return '—'
  let fmt = moneyFormatters.get('2')
  if (!fmt) {
    fmt = new Intl.NumberFormat('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    moneyFormatters.set('2', fmt)
  }
  const sign = n < 0 ? '-' : ''
  return `${sign}${symbol} ${fmt.format(Math.abs(n))}`
}

/** Cantidades: hasta 4 decimales, sin ceros sobrantes. */
export function formatQty(value: number | string | null | undefined, maxDecimals = 4): string {
  const n = typeof value === 'string' ? Number(value) : value
  if (n === null || n === undefined || Number.isNaN(n)) return '—'
  return new Intl.NumberFormat('es-NI', { minimumFractionDigits: 0, maximumFractionDigits: maxDecimals }).format(n)
}

export function formatDateTime(iso: string | null | undefined, timeZone = 'America/Managua'): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('es-NI', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(iso))
}

export function formatDate(iso: string | null | undefined, timeZone = 'America/Managua'): string {
  if (!iso) return '—'
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00Z`) : new Date(iso)
  return new Intl.DateTimeFormat('es-NI', { dateStyle: 'medium', timeZone }).format(d)
}

export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '')).toUpperCase()
}

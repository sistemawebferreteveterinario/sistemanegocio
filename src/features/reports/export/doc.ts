/**
 * Modelo común de un reporte exportable. Cada reporte arma un `ReportDoc`
 * con sus cifras y tablas; luego se convierte a Excel (xlsx.ts) o a PDF
 * (pdf.ts). Así ambos formatos muestran exactamente lo mismo.
 */
import { formatDate, formatDateTime, formatMoney, formatQty } from '@/lib/format'

/** Cómo se muestra cada valor. */
export type Kind = 'money' | 'int' | 'qty' | 'pct' | 'text' | 'date' | 'datetime' | 'month'

export type DocValue = string | number | null

export interface DocColumn {
  header: string
  kind: Kind
  /** Ancho aproximado en caracteres (Excel) y peso relativo (PDF). */
  width?: number
}

export interface DocTable {
  title: string
  columns: DocColumn[]
  rows: DocValue[][]
  /** Fila de totales al pie (mismo número de columnas). */
  totals?: DocValue[]
  /** Aclaración corta debajo del título. */
  note?: string
}

export interface DocMetric {
  label: string
  value: DocValue
  kind: Kind
  hint?: string
}

export interface ReportDoc {
  /** Nombre base del archivo, sin extensión. */
  fileBase: string
  title: string
  /** Texto del periodo («1 dic 2026 al 31 dic 2026») o null si es un corte al día. */
  period: string | null
  store: string
  currency: string
  timeZone: string
  generatedAt: Date
  generatedBy: string
  metrics: DocMetric[]
  tables: DocTable[]
  /** Hoja horizontal en el PDF (tablas anchas). */
  landscape?: boolean
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

/** «2026-12» o «2026-12-01» → «diciembre 2026». */
export function monthLabel(ym: string): string {
  const m = Number(ym.slice(5, 7))
  return `${MONTHS[m - 1] ?? ym.slice(5, 7)} ${ym.slice(0, 4)}`
}

const intFmt = new Intl.NumberFormat('es-NI', { maximumFractionDigits: 0 })
const pctFmt = new Intl.NumberFormat('es-NI', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** Texto de un valor tal como se ve en pantalla y en el PDF. */
export function formatValue(v: DocValue, kind: Kind, currency: string, timeZone: string): string {
  if (v === null || v === '') return kind === 'text' ? '' : '—'
  if (!fitsKind(v, kind)) return String(v)
  switch (kind) {
    case 'money': return formatMoney(Number(v), currency)
    case 'int': return intFmt.format(Number(v))
    case 'qty': return formatQty(Number(v))
    case 'pct': return `${pctFmt.format(Number(v))}%`
    case 'date': return formatDate(String(v), timeZone)
    case 'datetime': return formatDateTime(String(v), timeZone)
    case 'month': return monthLabel(String(v))
    default: return String(v)
  }
}

/**
 * ¿El valor corresponde al tipo de la columna? Las filas de totales llevan
 * textos como «Total» en columnas de fecha o número: esos se muestran como texto.
 */
export function fitsKind(v: DocValue, kind: Kind): boolean {
  if (v === null) return true
  if (kind === 'money' || kind === 'int' || kind === 'qty' || kind === 'pct') return typeof v === 'number' || (v.trim() !== '' && Number.isFinite(Number(v)))
  if (kind === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(String(v))
  if (kind === 'month') return /^\d{4}-\d{2}/.test(String(v))
  if (kind === 'datetime') return !Number.isNaN(Date.parse(String(v)))
  return true
}

export const isNumericKind = (k: Kind) => k === 'money' || k === 'int' || k === 'qty' || k === 'pct'

/** Margen en %: ganancia / venta. */
export const marginPct = (profit: number | null, revenue: number) => (profit === null || revenue <= 0 ? null : Math.round((profit / revenue) * 1000) / 10)

/** Encabezado del periodo: «Periodo: …» o, en reportes al día, «Corte al 6 dic 2026». */
export const periodLine = (d: ReportDoc) => (d.period ? `Periodo: ${d.period}` : `Corte al ${formatDate(d.generatedAt.toISOString(), d.timeZone)}`)

/** «Generado el 6 dic 2026, 7:03 p. m. por Ana» */
export const generatedLine = (d: ReportDoc) => `Generado el ${formatDateTime(d.generatedAt.toISOString(), d.timeZone)} por ${d.generatedBy}`

/** Nombre de archivo seguro: sin tildes ni símbolos raros. */
export function safeFileName(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'reporte'
}

/** Descarga un archivo generado en el navegador. */
export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

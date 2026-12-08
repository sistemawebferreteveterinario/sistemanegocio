/**
 * Reporte → archivo Excel (.xlsx) con formato: encabezado con el negocio,
 * hoja «Resumen» con las cifras principales y una hoja por tabla, con
 * encabezados fijos, montos en córdobas, fechas reales y fila de totales.
 * Este módulo se carga solo cuando el usuario presiona «Excel».
 */
import writeXlsxFile from 'write-excel-file/browser'
import type { Cell, CellObject, Row, Sheet } from 'write-excel-file/browser'
import { downloadBlob, periodLine, fitsKind, generatedLine, isNumericKind, monthLabel, safeFileName, type DocColumn, type DocValue, type Kind, type ReportDoc } from './doc'

const INK = '#171717'
const BRAND = '#F5C400'
const MIST = '#F3F4F6'
const LINE = '#E5E7EB'

const excelFormat = (kind: Kind, currency: string): string | undefined => {
  switch (kind) {
    case 'money': return `"${currency.replace(/"/g, '')}" #,##0.00;-"${currency.replace(/"/g, '')}" #,##0.00`
    case 'int': return '#,##0'
    case 'qty': return '#,##0.00##'
    case 'pct': return '0.0"%"'
    case 'date': return 'dd/mm/yyyy'
    case 'datetime': return 'dd/mm/yyyy hh:mm'
    default: return undefined
  }
}

/** Fecha y hora de pared en la zona de la tienda, expresada como UTC (así la escribe Excel). */
function wallClock(iso: string, timeZone: string): Date {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]))
  return new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second)))
}

type Style = Omit<CellObject, 'value' | 'type'>

/** Celda con el tipo correcto para que Excel pueda sumar y ordenar. */
export function toCell(v: DocValue, kind: Kind, currency: string, timeZone: string, style: Style = {}): Cell {
  const align = isNumericKind(kind) || kind === 'date' || kind === 'datetime' ? 'right' : 'left'
  if (v === null || v === '') return { value: '', type: String, align, ...style }
  if (!fitsKind(v, kind)) return { value: String(v), type: String, align, ...style }
  if (isNumericKind(kind)) return { value: Number(v), type: Number, format: excelFormat(kind, currency), align, ...style }
  if (kind === 'date') {
    const s = String(v)
    return { value: new Date(Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)))), type: Date, format: excelFormat(kind, currency), align, ...style }
  }
  if (kind === 'datetime') return { value: wallClock(String(v), timeZone), type: Date, format: excelFormat(kind, currency), align, ...style }
  if (kind === 'month') return { value: monthLabel(String(v)), type: String, align, ...style }
  return { value: String(v), type: String, align, ...style }
}

/** Fila que ocupa `span` columnas (las demás celdas quedan vacías, como pide la librería). */
const spanned = (value: string, span: number, style: Style): Row => [
  { value, type: String, columnSpan: span, ...style },
  ...Array.from({ length: span - 1 }, () => null),
]

const headerRows = (doc: ReportDoc, title: string, span: number): Row[] => [
  spanned(doc.store, span, { fontWeight: 'bold', fontSize: 12, textColor: '#FFFFFF', backgroundColor: INK, height: 22, alignVertical: 'center' }),
  spanned(title, span, { fontWeight: 'bold', fontSize: 15, textColor: INK, backgroundColor: BRAND, height: 26, alignVertical: 'center' }),
  spanned(periodLine(doc), span, { fontWeight: 'bold', textColor: '#303236' }),
  spanned(generatedLine(doc), span, { textColor: '#6B7280', fontStyle: 'italic' }),
]

/** Nombre de hoja válido: máximo 31 caracteres, sin []:*?/\ y sin repetirse. */
export function sheetName(title: string, used: Set<string>): string {
  const base = title.replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Hoja'
  let name = base
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base.slice(0, 31 - String(i).length - 1)} ${i}`
  used.add(name.toLowerCase())
  return name
}

const colWidth = (c: DocColumn) => c.width ?? (c.kind === 'money' ? 16 : c.kind === 'text' ? 28 : c.kind === 'datetime' ? 18 : 13)

export function buildSheets(doc: ReportDoc): Sheet<Blob>[] {
  const used = new Set<string>()
  const sheets: Sheet<Blob>[] = []

  // Hoja «Resumen»: cifras principales.
  const sumRows: Row[] = [...headerRows(doc, doc.title, 3), []]
  const head = (t: string, align: 'left' | 'right' = 'left'): Cell => ({ value: t, type: String, fontWeight: 'bold', textColor: '#FFFFFF', backgroundColor: INK, align })
  sumRows.push([head('Indicador'), head('Valor', 'right'), head('Detalle')])
  for (const m of doc.metrics) {
    sumRows.push([
      { value: m.label, type: String, fontWeight: 'bold', bottomBorderStyle: 'thin', bottomBorderColor: LINE },
      toCell(m.value, m.kind, doc.currency, doc.timeZone, { bottomBorderStyle: 'thin', bottomBorderColor: LINE, fontWeight: 'bold' }),
      { value: m.hint ?? '', type: String, textColor: '#6B7280', bottomBorderStyle: 'thin', bottomBorderColor: LINE },
    ])
  }
  if (doc.tables.length) {
    sumRows.push([], [{ value: 'Detalle en las hojas:', type: String, fontWeight: 'bold' }])
    for (const t of doc.tables) sumRows.push([{ value: `• ${t.title} (${t.rows.length} ${t.rows.length === 1 ? 'fila' : 'filas'})`, type: String }])
  }
  sheets.push({ data: sumRows, sheet: sheetName('Resumen', used), columns: [{ width: 34 }, { width: 20 }, { width: 46 }], showGridLines: false })

  // Una hoja por tabla.
  for (const t of doc.tables) {
    const span = Math.max(t.columns.length, 3)
    const rows: Row[] = [...headerRows(doc, `${doc.title} · ${t.title}`, span)]
    rows.push(t.note ? spanned(t.note, span, { textColor: '#6B7280', wrap: true }) : [])
    rows.push(t.columns.map((c) => ({
      value: c.header, type: String, fontWeight: 'bold', textColor: '#FFFFFF', backgroundColor: INK,
      align: isNumericKind(c.kind) || c.kind === 'date' || c.kind === 'datetime' ? 'right' : 'left', wrap: true,
    }) as Cell))
    const headerIndex = rows.length
    t.rows.forEach((r, i) => {
      const zebra: Style = i % 2 === 1 ? { backgroundColor: '#FAFAFA' } : {}
      rows.push(t.columns.map((c, j) => toCell(r[j] ?? null, c.kind, doc.currency, doc.timeZone, { bottomBorderStyle: 'thin', bottomBorderColor: LINE, ...zebra })))
    })
    if (t.totals) {
      rows.push(t.columns.map((c, j) => toCell(t.totals![j] ?? null, c.kind, doc.currency, doc.timeZone, {
        fontWeight: 'bold', backgroundColor: MIST, topBorderStyle: 'medium', topBorderColor: INK,
      })))
    }
    sheets.push({ data: rows, sheet: sheetName(t.title, used), columns: t.columns.map((c) => ({ width: colWidth(c) })), stickyRowsCount: headerIndex, showGridLines: false, ...(doc.landscape ? { orientation: 'landscape' as const } : {}) })
  }
  return sheets
}

export async function exportXlsx(doc: ReportDoc): Promise<void> {
  const blob = await writeXlsxFile(buildSheets(doc), { fontFamily: 'Calibri', fontSize: 11 }).toBlob()
  await downloadBlob(blob, `${safeFileName(doc.fileBase)}.xlsx`)
}

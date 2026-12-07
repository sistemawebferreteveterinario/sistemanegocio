/**
 * Reporte → PDF listo para imprimir o enviar: encabezado con el negocio y el
 * periodo, recuadros con las cifras principales, tablas con encabezado que
 * se repite en cada página, totales al pie y «Página X de Y».
 * Este módulo se carga solo cuando el usuario presiona «PDF».
 */
import { jsPDF } from 'jspdf'
import { autoTable } from 'jspdf-autotable'
import { downloadBlob, periodLine, formatValue, generatedLine, isNumericKind, safeFileName, type ReportDoc } from './doc'

type RGB = [number, number, number]
const INK: RGB = [23, 23, 23]
const BRAND: RGB = [245, 196, 0]
const GRAPHITE: RGB = [48, 50, 54]
const MIST: RGB = [243, 244, 246]
const GRAY: RGB = [107, 114, 128]
const LINE: RGB = [229, 231, 235]

const M = 14 // margen lateral (mm)
const TOP = 32 // donde empieza el contenido debajo del encabezado
const BOTTOM = 16

/** Las fuentes estándar del PDF no traen espacios especiales que usa Intl (p. m.). */
const clean = (s: string) => s.replace(/[\u202f\u00a0\u2009]/g, ' ').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"')

export function buildPdf(doc: ReportDoc): jsPDF {
  const pdf = new jsPDF({ orientation: doc.landscape ? 'landscape' : 'portrait', unit: 'mm', format: 'letter', compress: true })
  pdf.setProperties({ title: `${doc.title} - ${doc.store}`, subject: periodLine(doc), creator: 'Sistema POS', author: doc.generatedBy })
  const W = pdf.internal.pageSize.getWidth()
  const H = pdf.internal.pageSize.getHeight()
  const fmt = (v: Parameters<typeof formatValue>[0], k: Parameters<typeof formatValue>[1]) => clean(formatValue(v, k, doc.currency, doc.timeZone))

  let y = TOP

  // --- Cifras principales en recuadros ---
  if (doc.metrics.length) {
    const perRow = doc.landscape ? 5 : 4
    const gap = 3
    const bw = (W - 2 * M - gap * (perRow - 1)) / perRow
    const bh = 19
    doc.metrics.forEach((m, i) => {
      const col = i % perRow
      const row = Math.floor(i / perRow)
      const x = M + col * (bw + gap)
      const by = y + row * (bh + gap)
      const first = i === 0
      pdf.setDrawColor(...(first ? INK : LINE))
      pdf.setFillColor(...(first ? INK : ([255, 255, 255] as RGB)))
      pdf.roundedRect(x, by, bw, bh, 2, 2, 'FD')
      pdf.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(...(first ? ([210, 210, 210] as RGB) : GRAY))
      pdf.text(clean(m.label), x + 3, by + 5, { maxWidth: bw - 6 })
      pdf.setFont('helvetica', 'bold').setFontSize(11.5).setTextColor(...(first ? ([255, 255, 255] as RGB) : INK))
      pdf.text(fmt(m.value, m.kind), x + 3, by + 11.5, { maxWidth: bw - 6 })
      if (m.hint) {
        pdf.setFont('helvetica', 'normal').setFontSize(6.8).setTextColor(...(first ? ([190, 190, 190] as RGB) : GRAY))
        pdf.text(clean(m.hint), x + 3, by + 16, { maxWidth: bw - 6 })
      }
    })
    y += Math.ceil(doc.metrics.length / perRow) * (bh + gap) + 4
  }

  // --- Tablas ---
  for (const t of doc.tables) {
    if (y > H - BOTTOM - 30) { pdf.addPage(); y = TOP }
    pdf.setFont('helvetica', 'bold').setFontSize(11).setTextColor(...INK)
    pdf.text(clean(t.title), M, y + 4)
    pdf.setFillColor(...BRAND).rect(M, y + 5.6, 14, 0.9, 'F')
    y += 8
    if (t.note) {
      pdf.setFont('helvetica', 'normal').setFontSize(7.8).setTextColor(...GRAY)
      const lines = pdf.splitTextToSize(clean(t.note), W - 2 * M) as string[]
      pdf.text(lines, M, y + 2.5)
      y += lines.length * 3.4 + 1.5
    }
    const columnStyles = Object.fromEntries(t.columns.map((c, i) => [i, {
      halign: isNumericKind(c.kind) || c.kind === 'date' || c.kind === 'datetime' ? 'right' as const : 'left' as const,
      ...(c.kind === 'text' ? {} : { cellWidth: 'wrap' as const }),
    }]))
    autoTable(pdf, {
      startY: y,
      margin: { left: M, right: M, top: TOP, bottom: BOTTOM },
      head: [t.columns.map((c) => clean(c.header))],
      body: t.rows.length ? t.rows.map((r) => t.columns.map((c, j) => fmt(r[j] ?? null, c.kind))) : [[{ content: 'Sin datos en este periodo', colSpan: t.columns.length, styles: { halign: 'center', textColor: GRAY } }]],
      foot: t.totals ? [t.columns.map((c, j) => { const v = t.totals![j]; return v === null || v === undefined || v === '' ? '' : fmt(v, c.kind) })] : undefined,
      showHead: 'everyPage',
      showFoot: 'lastPage',
      theme: 'plain',
      styles: { font: 'helvetica', fontSize: 8.3, cellPadding: { top: 1.6, bottom: 1.6, left: 2, right: 2 }, textColor: GRAPHITE, lineColor: LINE, lineWidth: { bottom: 0.15 }, overflow: 'linebreak' },
      headStyles: { fillColor: INK, textColor: [255, 255, 255], fontStyle: 'bold', lineWidth: 0 },
      footStyles: { fillColor: MIST, textColor: INK, fontStyle: 'bold', lineWidth: { top: 0.4 }, lineColor: INK },
      alternateRowStyles: { fillColor: [250, 250, 250] },
      columnStyles,
      didParseCell: (d) => {
        // El encabezado de las columnas numéricas va a la derecha, igual que sus valores.
        const c = t.columns[d.column.index]
        if (c && d.section !== 'body' && (isNumericKind(c.kind) || c.kind === 'date' || c.kind === 'datetime')) d.cell.styles.halign = 'right'
      },
    })
    y = ((pdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 9
  }

  // --- Encabezado y pie en todas las páginas ---
  const total = pdf.getNumberOfPages()
  for (let p = 1; p <= total; p++) {
    pdf.setPage(p)
    pdf.setFillColor(...INK).rect(0, 0, W, 24, 'F')
    pdf.setFillColor(...BRAND).rect(0, 24, W, 1.2, 'F')
    pdf.setFont('helvetica', 'bold').setFontSize(9).setTextColor(...BRAND)
    pdf.text(clean(doc.store.toUpperCase()), M, 9)
    pdf.setFont('helvetica', 'bold').setFontSize(16).setTextColor(255, 255, 255)
    pdf.text(clean(doc.title), M, 17.5)
    pdf.setFont('helvetica', 'bold').setFontSize(9).setTextColor(255, 255, 255)
    pdf.text(clean(periodLine(doc)), W - M, 11, { align: 'right' })
    pdf.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(200, 200, 200)
    pdf.text(clean(generatedLine(doc)), W - M, 16.5, { align: 'right' })
    pdf.setDrawColor(...LINE).setLineWidth(0.2).line(M, H - 10, W - M, H - 10)
    pdf.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(...GRAY)
    pdf.text(clean(`${doc.store} · ${doc.title}`), M, H - 6)
    pdf.text(`Página ${p} de ${total}`, W - M, H - 6, { align: 'right' })
  }
  return pdf
}

export async function exportPdf(doc: ReportDoc): Promise<void> {
  const blob = buildPdf(doc).output('blob')
  await downloadBlob(blob, `${safeFileName(doc.fileBase)}.pdf`)
}

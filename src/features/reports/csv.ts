import { saveBlob } from '@/desktop/saveFile'

/** Exportación CSV compatible con Excel (separador «;» y BOM UTF-8 para tildes). */
export interface CsvColumn<T> { header: string; value: (row: T) => string | number | null | undefined }

const cell = (v: string | number | null | undefined) => {
  if (v === null || v === undefined) return ''
  let s = typeof v === 'number' ? String(v) : v
  // Evita que Excel interprete el texto como fórmula.
  if (/^[=+\-@\t\r]/.test(s) && typeof v !== 'number') s = `'${s}`
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv<T>(rows: T[], columns: CsvColumn<T>[]): string {
  const lines = [columns.map((c) => cell(c.header)).join(';')]
  for (const r of rows) lines.push(columns.map((c) => cell(c.value(r))).join(';'))
  return lines.join('\r\n')
}

export function downloadCsv(filename: string, csv: string): Promise<boolean> {
  const blob = new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' })
  return saveBlob(blob, filename.endsWith('.csv') ? filename : `${filename}.csv`)
}

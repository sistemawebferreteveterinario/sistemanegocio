import { useRef, useState } from 'react'
import { FileSpreadsheet, FileText, Printer } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/toastContext'
import { toUserMessage } from '@/lib/errors'
import type { ReportDoc } from './doc'
import { canPrintDialog } from '@/desktop/platform'

type Format = 'xlsx' | 'pdf'

/**
 * Botones «Excel», «PDF» e «Imprimir». Mientras se genera un archivo los
 * botones quedan bloqueados: varios clics seguidos producen un solo archivo.
 */
export function ExportButtons({ build }: { build: () => ReportDoc | Promise<ReportDoc> }) {
  const toast = useToast()
  const [busy, setBusy] = useState<Format | null>(null)
  const lock = useRef(false)

  const run = async (format: Format) => {
    if (lock.current) return
    lock.current = true
    setBusy(format)
    try {
      const doc = await build()
      if (format === 'xlsx') await (await import('./xlsx')).exportXlsx(doc)
      else await (await import('./pdf')).exportPdf(doc)
      toast.success(format === 'xlsx' ? 'Archivo de Excel descargado.' : 'PDF descargado.')
    } catch (err) {
      toast.error(`No se pudo generar el archivo. ${toUserMessage(err)}`)
    } finally {
      lock.current = false
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      <Button variant="secondary" size="sm" icon={<FileSpreadsheet className="size-4 text-emerald-700" />} loading={busy === 'xlsx'} disabled={busy !== null} onClick={() => void run('xlsx')}>Excel</Button>
      <Button variant="secondary" size="sm" icon={<FileText className="size-4 text-red-600" />} loading={busy === 'pdf'} disabled={busy !== null} onClick={() => void run('pdf')}>PDF</Button>
      {canPrintDialog() && <Button variant="secondary" size="sm" icon={<Printer className="size-4" />} disabled={busy !== null} onClick={() => window.print()}>Imprimir</Button>}
    </div>
  )
}

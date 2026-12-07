import { useEffect, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft, Printer } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { canPrintDialog } from '@/desktop/platform'

const PAPER: Record<string, string> = { '58mm': '58mm', '80mm': '80mm', letter: 'letter' }
// Área imprimible real del cabezal térmico (80 mm → 72 mm; 58 mm → 48 mm).
const WIDTH: Record<string, string> = { '58mm': '48mm', '80mm': '72mm', letter: '190mm' }

/** Marco común de documentos imprimibles (ticket, recibo, estado de cuenta). */
export function PrintFrame({ paperWidth, ready, children }: { paperWidth: string; ready: boolean; children: ReactNode }) {
  const [params] = useSearchParams()
  const autoPrint = params.get('imprimir') === '1'
  useEffect(() => {
    if (!ready || !autoPrint || !canPrintDialog()) return
    const t = window.setTimeout(() => window.print(), 300)
    return () => window.clearTimeout(t)
  }, [ready, autoPrint])
  const letter = paperWidth === 'letter'
  const width = WIDTH[paperWidth] ?? '72mm'
  return (
    <div className="min-h-dvh bg-mist py-6 print:bg-white print:py-0">
      <style>{`@page { size: ${letter ? 'letter' : `${PAPER[paperWidth] ?? '80mm'} auto`}; margin: ${letter ? '12mm' : '0'}; }`}</style>
      <PrintBar />
      <article style={{ width }} className={`mx-auto bg-white p-3 font-mono leading-tight text-black shadow print:p-0 print:shadow-none ${paperWidth === '58mm' ? 'text-[10px]' : 'text-[12px]'}`}>
        {children}
      </article>
    </div>
  )
}

/** Botones de arriba: Imprimir y Cerrar. En la app de Android, solo «Volver» (no hay cuadro de impresión). */
export function PrintBar() {
  if (!canPrintDialog()) {
    return (
      <div className="mx-auto mb-4 flex justify-center gap-2 print:hidden">
        <Button variant="secondary" icon={<ArrowLeft className="size-4" />} onClick={() => window.history.back()} data-testid="print-back">Volver</Button>
      </div>
    )
  }
  return (
    <div className="mx-auto mb-4 flex justify-center gap-2 print:hidden">
      <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>Imprimir</Button>
      <Button variant="secondary" onClick={() => window.close()}>Cerrar</Button>
    </div>
  )
}

export function Sep() { return <hr className="my-1.5 border-t border-dashed border-black" /> }
export function Line({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return <div className={`flex justify-between gap-2 ${bold ? 'font-bold' : ''}`}><span className="min-w-0 break-words">{label}</span><span className="shrink-0 whitespace-nowrap">{value}</span></div>
}

export function StoreHeader({ st }: { st: { name: string; legal_name: string | null; tax_id: string | null; address: string | null; phone: string | null; logoUrl: string | null } }) {
  return (
    <header className="text-center">
      {st.logoUrl && <img src={st.logoUrl} alt="" className="mx-auto mb-1 max-h-16 object-contain" />}
      <p className="text-[1.2em] font-bold">{st.name}</p>
      {st.legal_name && <p>{st.legal_name}</p>}
      {st.tax_id && <p>RUC: {st.tax_id}</p>}
      {st.address && <p>{st.address}</p>}
      {st.phone && <p>Tel: {st.phone}</p>}
    </header>
  )
}

import { useEffect } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Printer } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { toUserMessage } from '@/lib/errors'
import { formatDate, formatDateTime, formatMoney, formatQty } from '@/lib/format'
import { fetchSale, fetchTicketStore, PAYMENT_LABEL } from './sales.service'

// Ancho del papel y área imprimible real del cabezal térmico (80 mm → 72 mm; 58 mm → 48 mm).
const PAPER: Record<string, string> = { '58mm': '58mm', '80mm': '80mm', letter: 'letter' }
const WIDTH: Record<string, string> = { '58mm': '48mm', '80mm': '72mm', letter: '190mm' }

/**
 * Ticket imprimible. Por ahora se imprime con el diálogo del navegador (sirve para
 * impresoras térmicas USB instaladas en el sistema operativo). La impresión directa
 * ESC/POS se integrará en la fase de impresión según el modelo de la impresora.
 */
export function TicketPage() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const autoPrint = params.get('imprimir') === '1'
  const sale = useQuery({ queryKey: ['sale', id], queryFn: () => fetchSale(id), enabled: !!id })
  // Los datos del negocio se toman del establecimiento de la venta, no del seleccionado.
  const storeId = sale.data?.store_id
  const info = useQuery({ queryKey: ['ticket-store', storeId], queryFn: () => fetchTicketStore(storeId as string), enabled: !!storeId, staleTime: 5 * 60_000 })
  const ready = sale.isSuccess && info.isSuccess

  useEffect(() => {
    if (!ready || !autoPrint) return
    const t = window.setTimeout(() => window.print(), 300)
    return () => window.clearTimeout(t)
  }, [ready, autoPrint])

  if (sale.isLoading || (sale.isSuccess && info.isPending && !info.error)) return <div className="p-6"><Spinner /></div>
  if (sale.error || info.error || !sale.data || !info.data) return <div className="p-6"><Alert tone="error">{toUserMessage(sale.error ?? info.error)}</Alert></div>

  const s = sale.data
  const st = info.data
  const sym = st.currency_symbol
  const width = WIDTH[st.ticket_paper_width] ?? '72mm'
  const paper = PAPER[st.ticket_paper_width] ?? '80mm'
  const small = st.ticket_paper_width === '58mm'

  return (
    <div className="min-h-dvh bg-mist py-6 print:bg-white print:py-0">
      <style>{`@page { size: ${st.ticket_paper_width === 'letter' ? 'letter' : `${paper} auto`}; margin: ${st.ticket_paper_width === 'letter' ? '12mm' : '0'}; } @media print { article { margin-left: auto; margin-right: auto; } }`}</style>
      <div className="mx-auto mb-4 flex justify-center gap-2 print:hidden">
        <Button icon={<Printer className="size-4" />} onClick={() => window.print()}>Imprimir</Button>
        <Button variant="secondary" onClick={() => window.close()}>Cerrar</Button>
      </div>
      <article style={{ width }} className={`mx-auto bg-white p-3 font-mono text-black shadow print:p-0 print:shadow-none ${small ? 'text-[10px]' : 'text-[12px]'} leading-tight`}>
        <header className="text-center">
          {st.logoUrl && <img src={st.logoUrl} alt="" className="mx-auto mb-1 max-h-16 object-contain" />}
          <p className="text-[1.2em] font-bold">{st.name}</p>
          {st.legal_name && <p>{st.legal_name}</p>}
          {st.tax_id && <p>RUC: {st.tax_id}</p>}
          {st.address && <p>{st.address}</p>}
          {st.phone && <p>Tel: {st.phone}</p>}
          {st.ticket_header && <p className="mt-1 whitespace-pre-line">{st.ticket_header}</p>}
        </header>
        <Sep />
        <p>Factura: <b>{s.invoice_code}</b></p>
        <p>Fecha: {formatDateTime(s.created_at, st.timezone)}</p>
        <p>Atendió: {s.seller_name}</p>
        <p>Cliente: {s.customer_name ?? 'Consumidor final'}</p>
        {s.status === 'voided' && <p className="my-1 border border-black text-center font-bold">*** VENTA ANULADA ***</p>}
        <Sep />
        <table className="w-full">
          <tbody>
            {s.items.map((i) => (
              <tr key={i.id} className="align-top">
                <td className="pb-1">
                  {i.product_name}
                  <br />
                  <span>{formatQty(i.quantity)} {i.unit_name} x {formatMoney(i.unit_price, sym)}</span>
                  {Number(i.discount_amount) > 0 && <><br /><span>Desc. -{formatMoney(i.discount_amount, sym)}</span></>}
                </td>
                <td className="whitespace-nowrap pb-1 text-right align-bottom">{formatMoney(i.line_total, sym)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Sep />
        <Line label="Subtotal" value={formatMoney(s.subtotal, sym)} />
        {Number(s.discount_total) > 0 && <Line label="Descuento" value={`-${formatMoney(s.discount_total, sym)}`} />}
        <Line label="TOTAL" value={formatMoney(s.total, sym)} bold />
        <Sep />
        {s.payments.map((p) => <Line key={p.id} label={PAYMENT_LABEL[p.method] ?? p.method} value={formatMoney(p.amount, sym)} />)}
        {Number(s.cash_received) > 0 && <Line label="Recibido" value={formatMoney(s.cash_received, sym)} />}
        {Number(s.change_amount) > 0 && <Line label="Vuelto" value={formatMoney(s.change_amount, sym)} bold />}
        {Number(s.credit_amount) > 0 && <>
          <Line label="Al crédito" value={formatMoney(s.credit_amount, sym)} bold />
          {s.due_date && <Line label="Vence" value={formatDate(`${s.due_date}T12:00:00Z`, st.timezone)} />}
          {s.customer_prev_balance !== null && <Line label="Saldo anterior" value={formatMoney(s.customer_prev_balance, sym)} />}
          {s.customer_new_balance !== null && <Line label="Saldo actual" value={formatMoney(s.customer_new_balance, sym)} bold />}
          <p className="mt-6 text-center">______________________<br />Firma del cliente</p>
        </>}
        {st.ticket_footer && <><Sep /><p className="whitespace-pre-line text-center">{st.ticket_footer}</p></>}
        <p className="mt-2 text-center">Gracias por su compra</p>
      </article>
    </div>
  )
}

function Sep() { return <hr className="my-1.5 border-t border-dashed border-black" /> }
function Line({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return <div className={`flex justify-between gap-2 ${bold ? 'font-bold' : ''}`}><span>{label}</span><span>{value}</span></div>
}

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
import { fetchLocalTicket, LOCAL_PREFIX } from '@/desktop/localTicket'
import { ticketUnit } from './ticketUnit'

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
  // Venta hecha sin internet: todo sale de lo guardado en esta computadora.
  const local = id.startsWith(LOCAL_PREFIX)
  const localTicket = useQuery({ queryKey: ['local-ticket', id], queryFn: () => fetchLocalTicket(id), enabled: local })
  const remote = useQuery({ queryKey: ['sale', id], queryFn: () => fetchSale(id), enabled: !!id && !local })
  const sale = local ? { ...localTicket, data: localTicket.data?.sale } : remote
  // Los datos del negocio se toman del establecimiento de la venta, no del seleccionado.
  const storeId = local ? undefined : remote.data?.store_id
  const remoteInfo = useQuery({ queryKey: ['ticket-store', storeId], queryFn: () => fetchTicketStore(storeId as string), enabled: !!storeId, staleTime: 5 * 60_000 })
  const info = local ? { ...localTicket, data: localTicket.data?.store } : remoteInfo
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
        {/* Cada línea: producto; debajo cantidad y unidad, precio de cada unidad e importe de la línea. */}
        <div className="flex justify-between gap-1 font-bold"><span>Cant. Unidad x Precio</span><span>Importe</span></div>
        <Sep />
        {s.items.map((i) => {
          const u = ticketUnit(i)
          return (
          <div key={i.id} className="pb-1" data-testid="ticket-line">
            <p className="break-words font-bold">{i.product_name}{u.detail && <span className="font-normal"> · {u.detail}</span>}</p>
            <div className="flex justify-between gap-2">
              <span className="min-w-0">{formatQty(i.quantity)} {u.qtySuffix} x <span className="whitespace-nowrap">{formatMoney(i.unit_price, sym)}</span></span>
              <span className="shrink-0 whitespace-nowrap">{formatMoney(Number(i.quantity) * Number(i.unit_price), sym)}</span>
            </div>
            {Number(i.discount_amount) > 0 && <>
              <div className="flex justify-between gap-2"><span>Descuento</span><span className="whitespace-nowrap">-{formatMoney(i.discount_amount, sym)}</span></div>
              <div className="flex justify-between gap-2 font-bold"><span>Total línea</span><span className="whitespace-nowrap">{formatMoney(i.line_total, sym)}</span></div>
            </>}
          </div>
          )
        })}
        <p>Artículos: {s.items.length}</p>
        <Sep />
        <Line label="Subtotal" value={formatMoney(s.subtotal, sym)} />
        {Number(s.discount_total) > 0 && <Line label="Descuento" value={`-${formatMoney(s.discount_total, sym)}`} />}
        <Line label="TOTAL" value={formatMoney(s.total, sym)} bold />
        <Sep />
        {s.payments.map((p) => <Line key={p.id} label={PAYMENT_LABEL[p.method] ?? p.method} value={formatMoney(p.amount, sym)} />)}
        {Number(s.cash_received) > 0 && <Line label="Recibido" value={formatMoney(s.cash_received, sym)} />}
        {Number(s.change_amount) > 0 && <Line label="Vuelto" value={formatMoney(s.change_amount, sym)} bold />}
        {/* Estado de cuenta del cliente: siempre que tenga deuda, aunque esta compra sea de contado. */}
        {s.customer_id && (Number(s.credit_amount) > 0 || Number(s.customer_prev_balance ?? 0) > 0) && <>
          {s.payments.length > 0 && <Sep />}
          <p className="text-center font-bold">ESTADO DE CUENTA</p>
          <Line label="Debía antes" value={formatMoney(s.customer_prev_balance ?? 0, sym)} />
          <Line label="Esta compra al crédito" value={formatMoney(s.credit_amount, sym)} />
          <div className="my-1 flex justify-between gap-2 border-y border-black py-0.5 text-[1.15em] font-bold">
            <span>DEBE EN TOTAL</span><span className="whitespace-nowrap">{formatMoney(s.customer_new_balance ?? Number(s.customer_prev_balance ?? 0) + Number(s.credit_amount), sym)}</span>
          </div>
          {Number(s.credit_amount) > 0 && s.due_date && <Line label="Esta compra vence" value={formatDate(`${s.due_date}T12:00:00Z`, st.timezone)} />}
          <p className="text-center text-[0.9em]">Saldo al {formatDateTime(s.created_at, st.timezone)}</p>
          {Number(s.credit_amount) > 0 && <p className="mt-6 text-center">______________________<br />Firma del cliente</p>}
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

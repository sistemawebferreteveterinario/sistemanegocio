import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney } from '@/lib/format'
import { fetchTicketStore } from '@/features/sales/sales.service'
import { Line, PrintFrame, Sep, StoreHeader } from '@/features/sales/PrintFrame'
import { fetchLocalReceipt, LOCAL_PREFIX } from '@/desktop/localTicket'
import { fetchPayment, METHOD_LABEL, paymentLabel, receiptCode } from './customers.service'

/** Recibo de abono imprimible (papel según la configuración del ticket). */
export function ReceiptPage() {
  const { id = '' } = useParams()
  // Abono hecho sin internet: sale de lo guardado en esta computadora.
  const local = id.startsWith(LOCAL_PREFIX)
  const localReceipt = useQuery({ queryKey: ['local-receipt', id], queryFn: () => fetchLocalReceipt(id), enabled: local })
  const remote = useQuery({ queryKey: ['payment', id], queryFn: () => fetchPayment(id), enabled: !!id && !local })
  const pay = local ? { ...localReceipt, data: localReceipt.data?.payment } : remote
  const storeId = local ? undefined : remote.data?.store_id
  const remoteInfo = useQuery({ queryKey: ['ticket-store', storeId], queryFn: () => fetchTicketStore(storeId as string), enabled: !!storeId, staleTime: 5 * 60_000 })
  const info = local ? { ...localReceipt, data: localReceipt.data?.store } : remoteInfo

  if (pay.isLoading || (pay.isSuccess && info.isPending && !info.error)) return <div className="p-6"><Spinner /></div>
  if (pay.error || info.error || !pay.data || !info.data) return <div className="p-6"><Alert tone="error">{toUserMessage(pay.error ?? info.error)}</Alert></div>
  const p = pay.data
  const st = info.data
  const sym = st.currency_symbol

  return (
    <PrintFrame paperWidth={st.ticket_paper_width} ready>
      <StoreHeader st={st} />
      <Sep />
      <p className="text-center font-bold">RECIBO DE ABONO</p>
      <p>Recibo: <b>{'payment_number' in p ? paymentLabel(p) : p.code}</b></p>
      {'pending' in p && p.pending && <p className="text-center text-[10px]">(sin internet · por enviar)</p>}
      <p>Fecha: {formatDateTime(p.created_at, st.timezone)}</p>
      <p>Recibió: {p.cashier}</p>
      <p>Cliente: {p.customer?.full_name ?? '—'}</p>
      {p.customer?.id_number && <p>Cédula: {p.customer.id_number}</p>}
      {'replaces_number' in p && p.replaces_number != null && <p>Corrige el recibo {receiptCode(p.replaces_number)}</p>}
      {p.status === 'voided' && <p className="my-1 border border-black text-center font-bold">*** ABONO ANULADO ***</p>}
      <Sep />
      <Line label="Saldo anterior" value={formatMoney(p.balance_before, sym)} />
      <Line label={`Abono (${METHOD_LABEL[p.method] ?? p.method})`} value={formatMoney(p.amount, sym)} bold />
      {p.reference && <Line label="Referencia" value={p.reference} />}
      <Line label="Saldo actual" value={formatMoney(p.balance_after, sym)} bold />
      {p.allocations.length > 0 && <>
        <Sep />
        <p>Aplicado a:</p>
        {p.allocations.map((a) => <Line key={a.id} label={`  ${a.invoice_code}`} value={formatMoney(a.amount, sym)} />)}
      </>}
      {p.notes && <><Sep /><p className="whitespace-pre-line">{p.notes}</p></>}
      <p className="mt-6 text-center">______________________<br />Firma de quien recibe</p>
      <p className="mt-2 text-center">Gracias por su pago</p>
    </PrintFrame>
  )
}

import { useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { toUserMessage } from '@/lib/errors'
import { formatDate, formatDateTime, formatMoney, formatQty } from '@/lib/format'
import { fetchTicketStore } from '@/features/sales/sales.service'
import { Line, PrintFrame, Sep, StoreHeader } from '@/features/sales/PrintFrame'
import { fetchCustomer, fetchOpenReceivables, fetchStatement, MOVEMENT_LABEL } from './customers.service'
import { ticketUnit } from '@/features/sales/ticketUnit'

const d = (iso: string, tz: string) => formatDate(`${iso}T12:00:00Z`, tz)

/** Estado de cuenta imprimible del cliente para un período. */
export function StatementPrintPage() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const from = params.get('desde') ?? ''
  const to = params.get('hasta') ?? ''
  const customer = useQuery({ queryKey: ['customer-print', id], queryFn: () => fetchCustomer(id), enabled: !!id })
  const storeId = customer.data?.store_id
  const info = useQuery({ queryKey: ['ticket-store', storeId], queryFn: () => fetchTicketStore(storeId as string), enabled: !!storeId, staleTime: 5 * 60_000 })
  const tz = info.data?.timezone ?? 'America/Managua'
  const st = useQuery({ queryKey: ['statement-print', id, from, to, tz], queryFn: () => fetchStatement(id, from, to, tz), enabled: info.isSuccess })
  const open = useQuery({ queryKey: ['customer-detail', id, 'open'], queryFn: () => fetchOpenReceivables(id), enabled: !!id })

  const error = customer.error ?? info.error ?? st.error ?? open.error
  if (error) return <div className="p-6"><Alert tone="error">{toUserMessage(error)}</Alert></div>
  if (!customer.data || !info.data || !st.data || !open.data) return <div className="p-6"><Spinner /></div>
  const c = customer.data
  const s = info.data
  const sym = s.currency_symbol

  return (
    <PrintFrame paperWidth={s.ticket_paper_width} ready>
      <StoreHeader st={s} />
      <Sep />
      <p className="text-center font-bold" data-testid="statement-title">ESTADO DE CUENTA DE CRÉDITO</p>
      <p className="text-center text-[0.9em]">(Todo lo que aparece aquí lo llevó al crédito)</p>
      <p>Cliente: <b>{c.full_name}</b></p>
      {c.id_number && <p>Cédula: {c.id_number}</p>}
      {c.phone && <p>Tel: {c.phone}</p>}
      <p>Período: {from ? d(from, tz) : 'inicio'} – {to ? d(to, tz) : 'hoy'}</p>
      <p>Emitido: {formatDateTime(new Date().toISOString(), tz)}</p>
      <Sep />
      <Line label="Saldo inicial" value={formatMoney(st.data.opening, sym)} bold />
      {st.data.lines.map((l) => (
        <div key={l.id} className="py-0.5">
          {/* Las compras al crédito no repiten «Venta al crédito»: el encabezado ya lo dice. */}
          {l.movement_type === 'charge'
            ? <Line label={`${formatDate(l.created_at, tz)} ${l.document}`} value={`+${formatMoney(Math.abs(l.amount), sym)}`} />
            : <>
              <p>{formatDate(l.created_at, tz)} {l.document}</p>
              <Line label={`  ${MOVEMENT_LABEL[l.movement_type] ?? l.movement_type}`} value={`${l.amount > 0 ? '+' : '-'}${formatMoney(Math.abs(l.amount), sym)}`} />
            </>}
          {l.items.length > 0 && (
            <div className="pl-2" data-testid="statement-items">
              {l.items.map((it, n) => {
                const u = ticketUnit(it)
                return (
                  <div key={n} className="flex justify-between gap-2">
                    <span className="min-w-0 break-words">{formatQty(it.quantity)} {u.qtySuffix} {it.product_name}{u.detail ? ` (${u.detail})` : ''}</span>
                    <span className="whitespace-nowrap">{formatMoney(it.line_total, sym)}</span>
                  </div>
                )
              })}
            </div>
          )}
          <Line label="  Saldo" value={formatMoney(l.balance_after, sym)} />
        </div>
      ))}
      {st.data.lines.length === 0 && <p className="text-center">Sin movimientos en el período</p>}
      <Sep />
      <Line label="Compras al crédito" value={formatMoney(st.data.charges, sym)} />
      <Line label="Abonos" value={formatMoney(st.data.credits, sym)} />
      <Line label="SALDO FINAL" value={formatMoney(st.data.closing, sym)} bold />
      {open.data.length > 0 && <>
        <Sep />
        <p className="font-bold">Facturas pendientes (hoy)</p>
        {open.data.map((r) => (
          <Line key={r.id} label={`${r.invoice_code}${r.due_date ? ` v.${d(r.due_date, tz)}` : ''}`} value={formatMoney(r.balance, sym)} />
        ))}
        <Line label="Saldo actual" value={formatMoney(c.balance, sym)} bold />
      </>}
      <p className="mt-2 text-center">Gracias por su preferencia</p>
    </PrintFrame>
  )
}

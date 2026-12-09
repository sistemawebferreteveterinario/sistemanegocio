import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney } from '@/lib/format'
import { fetchTicketStore } from '@/features/sales/sales.service'
import { Line, PrintFrame, Sep, StoreHeader } from '@/features/sales/PrintFrame'
import { fetchMovements, fetchSession, MOVEMENT_LABEL } from './cash.service'

/** Arqueo de caja (cierre o corte parcial) imprimible. */
export function CashReportPage() {
  const { id = '' } = useParams()
  const s = useQuery({ queryKey: ['cash-session', id], queryFn: () => fetchSession(id), enabled: !!id })
  const movs = useQuery({ queryKey: ['cash-movements', id], queryFn: () => fetchMovements(id), enabled: !!id })
  const storeId = s.data?.store_id
  const info = useQuery({ queryKey: ['ticket-store', storeId], queryFn: () => fetchTicketStore(storeId as string), enabled: !!storeId, staleTime: 5 * 60_000 })
  const error = s.error ?? movs.error ?? info.error
  if (error) return <div className="p-6"><Alert tone="error">{toUserMessage(error)}</Alert></div>
  if (!s.data || !movs.data || !info.data) return <div className="p-6"><Spinner /></div>
  const d = s.data
  const st = info.data
  const sym = st.currency_symbol
  const tz = st.timezone
  const closed = d.status === 'closed'

  return (
    <PrintFrame paperWidth={st.ticket_paper_width} ready>
      <StoreHeader st={st} />
      <Sep />
      <p className="text-center font-bold">{closed ? 'ARQUEO DE CAJA' : 'CORTE PARCIAL'}</p>
      <p>Caja: {d.register_name}</p>
      <p>Cajero: {d.opened_by_name}</p>
      <p>Apertura: {formatDateTime(d.opened_at, tz)}</p>
      {closed && <p>Cierre: {formatDateTime(d.closed_at, tz)}</p>}
      {closed && d.closed_by_name && <p>Cerró: {d.closed_by_name}</p>}
      {!closed && <p>Impreso: {formatDateTime(new Date().toISOString(), tz)}</p>}
      <Sep />
      <Line label="Fondo inicial" value={formatMoney(d.opening_amount, sym)} />
      <Line label="Ventas efectivo" value={formatMoney(d.cash_sales, sym)} />
      <Line label="Abonos efectivo" value={formatMoney(d.cash_payments, sym)} />
      <Line label="Ingresos" value={formatMoney(d.income, sym)} />
      <Line label="Dinero sacado" value={formatMoney(d.expense, sym)} />
      {d.refunds !== 0 && <Line label="Anulado otros días" value={formatMoney(d.refunds, sym)} />}
      <Line label="EFECTIVO ESPERADO" value={formatMoney(d.closing_expected ?? d.expected_amount, sym)} bold />
      {closed && <>
        <Line label="Efectivo contado" value={formatMoney(d.counted_amount, sym)} bold />
        <Line label={d.difference === 0 ? 'Diferencia' : (d.difference ?? 0) < 0 ? 'FALTANTE' : 'SOBRANTE'} value={formatMoney(d.difference, sym)} bold />
      </>}
      <Sep />
      <p>Otros medios (no efectivo):</p>
      <Line label="  Tarjeta" value={formatMoney(d.card_total, sym)} />
      <Line label="  Transferencia" value={formatMoney(d.transfer_total, sym)} />
      <Line label="  Crédito" value={formatMoney(d.credit_total, sym)} />
      <Line label="  N.º de ventas" value={String(d.sales_count)} />
      {movs.data.some((m) => m.movement_type === 'income' || m.movement_type === 'expense') && <>
        <Sep />
        <p>Dinero metido y sacado:</p>
        {movs.data.filter((m) => m.movement_type === 'income' || m.movement_type === 'expense').map((m) => (
          <Line key={m.id} label={`  ${m.movement_type === 'expense' ? '- ' : '+ '}${(m.description ?? MOVEMENT_LABEL[m.movement_type] ?? '').slice(0, 22)}`} value={formatMoney(Math.abs(m.amount), sym)} />
        ))}
      </>}
      {d.close_notes && <><Sep /><p className="whitespace-pre-line">{d.close_notes}</p></>}
      <p className="mt-6 text-center">______________________<br />Firma del cajero</p>
      <p className="mt-4 text-center">______________________<br />Firma de supervisión</p>
    </PrintFrame>
  )
}

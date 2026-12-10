import { useDeferredValue, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Ban, ChevronLeft, ChevronRight, ClipboardList, HandCoins, Pencil, Printer, RotateCcw, Search, ShoppingCart } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { DataTable } from '@/components/ui/DataTable'
import { SelectField, TextField } from '@/components/ui/Field'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { openReceipt, todayIn } from '@/features/customers/shared'
import { fetchPayments, type PaymentRow } from '@/features/customers/customers.service'
import { PAYMENT_METHOD_LABELS } from '@/features/dashboard/labels'
import { Metric, RangeFilter, type DateRange } from '@/features/reports/components'
import { rangeFor } from '@/features/reports/range'
import { fetchSalesTotals } from '@/features/reports/reports.service'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney } from '@/lib/format'
import { cn } from '@/lib/cn'
import { fetchSales, type SaleFilters } from './sales.service'
import { withinEditWindow } from './editSale'
import { openTicket } from '@/features/pos/shared'
import { useToast } from '@/components/ui/toastContext'
import { CorrectPaymentDialog, RegisterAgainDialog, VoidPaymentDialog, type CorrectTarget } from '@/features/customers/CustomerDialogs'
import { useListState } from '@/lib/useListState'

/** Botones de la fila: no abren la venta al tocarlos. */
function RowActions({ children }: { children: React.ReactNode }) {
  return <span className="-my-1 flex justify-end gap-0.5" onClick={(e) => e.stopPropagation()} data-testid="row-actions">{children}</span>
}

const PAGE_SIZE = 25
type View = SaleFilters['type'] | 'payments'
const TYPES: Array<{ key: View; label: string }> = [
  { key: 'all', label: 'Todas' },
  { key: 'cash', label: 'De contado' },
  { key: 'credit', label: 'Al crédito' },
  { key: 'mixed', label: 'Pagó una parte + crédito' },
  { key: 'payments', label: 'Abonos de clientes' },
]

export function SalesPage() {
  const store = useStore()
  const { can } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const today = todayIn(store.timezone)
  // «Hoy», «Este mes»…: se recalculan al volver (el programa puede quedar abierto de un día a otro).
  const [range, setRange] = useListState<DateRange>('ventas.periodo', () => ({ key: 'today', ...rangeFor('today', today) }),
    (r) => (r.key === 'custom' ? r : { key: r.key, ...rangeFor(r.key, today) }))
  const [search, setSearch] = useListState('ventas.buscar', '')
  const [status, setStatus] = useListState<SaleFilters['status']>('ventas.estado', 'all')
  const [view, setView] = useListState<View>('ventas.vista', 'all')
  const type: SaleFilters['type'] = view === 'payments' ? 'all' : view
  const [page, setPage] = useListState('ventas.pagina', 0)
  const deferred = useDeferredValue(search)
  const filters: SaleFilters = { search: deferred, status, type, from: range.from, to: range.to, page, pageSize: PAGE_SIZE }
  const sales = useQuery({
    queryKey: ['sales', store.store_id, filters],
    queryFn: () => fetchSales(store.store_id, filters, store.timezone),
    placeholderData: keepPreviousData,
    enabled: view !== 'payments',
  })
  const totals = useQuery({
    queryKey: ['sales', store.store_id, 'totals', range.from, range.to],
    queryFn: () => fetchSalesTotals(store.store_id, range.from, range.to),
    placeholderData: keepPreviousData,
  })
  const total = sales.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const reset = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(0) }
  const sym = store.currency_symbol
  const t = totals.data

  return (
    <>
      <PageHeader
        title="Ventas"
        description={can('sales.view_all') ? 'Todas las ventas del negocio: de contado y al crédito.' : 'Sus ventas registradas.'}
        actions={can('sales.create') && <Button icon={<ShoppingCart className="size-4" />} onClick={() => navigate('/pos')}>Nueva venta</Button>}
      />
      <div className="mb-4"><RangeFilter value={range} today={today} onChange={reset(setRange)} /></div>

      {totals.error ? <Alert tone="error" className="mb-4">{toUserMessage(totals.error)}</Alert> : (
        // Igual que el panel: contado + abonos = cobrado; el crédito va aparte.
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="sales-totals">
          <Metric label="Ventas de contado" value={t ? formatMoney(t.paid, sym) : '…'}
            hint={t ? `Efectivo ${formatMoney(t.by_method.cash, sym)} · Tarjeta ${formatMoney(t.by_method.card, sym)} · Transf. ${formatMoney(t.by_method.transfer, sym)}` : undefined} />
          <Metric label="Abonos de clientes" value={t ? formatMoney(t.payments.total, sym) : '…'}
            hint={t ? `${t.payments.count} ${t.payments.count === 1 ? 'abono' : 'abonos'} · Efectivo ${formatMoney(t.payments.cash, sym)} · Tarjeta ${formatMoney(t.payments.card, sym)} · Transf. ${formatMoney(t.payments.transfer, sym)}` : undefined} />
          <Metric tone="dark" label="Cobrado total" value={t ? formatMoney(t.paid + t.payments.total, sym) : '…'} hint="Contado + abonos: todo lo que entró" />
          <Metric label="Vendido al crédito" value={t ? formatMoney(t.credit, sym) : '…'} tone={t && t.credit > 0 ? 'warn' : undefined} hint={t ? `${t.credit_count} ${t.credit_count === 1 ? 'venta' : 'ventas'} al crédito · aún no cobrado` : undefined} />
        </div>
      )}

      <div className="mb-3 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Qué mostrar">
        {TYPES.filter((x) => x.key !== 'payments' || can('customers.view')).map((x) => (
          <button key={x.key} type="button" aria-pressed={view === x.key} onClick={() => reset(setView)(x.key)}
            className={cn('shrink-0 rounded-lg border px-3 py-1.5 text-sm font-medium', view === x.key ? 'border-brand bg-brand text-ink' : 'border-line bg-white text-graphite hover:border-gray-400')}>
            {x.label}
          </button>
        ))}
      </div>
      {view === 'payments' ? <PaymentsList range={range} /> : <>
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-2">
        <div className="relative">
          <TextField label="N.º de factura" type="search" value={search} onChange={(e) => reset(setSearch)(e.target.value)} placeholder="Código" className="pl-9" />
          <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-gray-400" aria-hidden="true" />
        </div>
        <SelectField label="Estado" value={status} onChange={(e) => reset(setStatus)(e.target.value as SaleFilters['status'])}>
          <option value="all">Todas</option><option value="completed">Completadas</option><option value="voided">Anuladas</option>
        </SelectField>
      </Card>
      <Card>
        {sales.isLoading ? <Spinner className="m-6" /> : sales.error ? <Alert tone="error" className="m-4">{toUserMessage(sales.error)}</Alert> : total === 0 ? (
          <EmptyState icon={ClipboardList} title="Sin ventas" description="No hay ventas con estos filtros." />
        ) : (
          <>
            <DataTable rows={sales.data?.rows ?? []} rowKey={(s) => s.id} onRowClick={(s) => navigate(`/ventas/${s.id}`)}
              rowClassName={(s) => (s.status === 'voided' ? 'opacity-60' : undefined)}
              columns={[
                { header: 'Factura', cell: (s) => <span className="font-medium">{s.invoice_code}</span>, mobile: 'title' },
                { header: 'Fecha', cell: (s) => <span className="text-gray-600"><span className="block whitespace-nowrap">{formatDateTime(s.created_at, store.timezone)}</span><span className="block text-xs text-gray-500">{s.seller_name}</span></span> },
                { header: 'Cliente', cell: (s) => s.customer_name ?? <span className="text-gray-400">Consumidor final</span> },
                { header: 'Pago', cell: (s) => <TypeBadge type={s.sale_type} /> },
                { header: 'Total', cell: (s) => <span className="font-medium">{formatMoney(s.total, sym)}</span>, align: 'right', mobile: 'value' },
                { header: 'Saldo crédito', cell: (s) => (Number(s.credit_amount) > 0 ? formatMoney(s.credit_amount, sym) : '—'), align: 'right' },
                { header: 'Estado', cell: (s) => (s.status === 'voided'
                  ? (s.replaced_by_sale_id ? <Badge tone="neutral">Editada</Badge> : <Badge tone="danger">Anulada</Badge>)
                  : s.replaces_sale_id ? <Badge tone="brand">Corregida</Badge> : <Badge tone="success">Completada</Badge>) },
                { header: '', align: 'right', cell: (s) => (
                  <RowActions>
                    <Button size="sm" variant="ghost" aria-label={`Imprimir ${s.invoice_code}`} title="Reimprimir ticket" icon={<Printer className="size-4" />} onClick={() => openTicket(s.id, s.status !== 'voided', toast)} />
                    {s.status !== 'voided' && can('sales.edit') && withinEditWindow(s.created_at) && (
                      <Button size="sm" variant="ghost" aria-label={`Editar ${s.invoice_code}`} title="Editar venta" icon={<Pencil className="size-4" />} onClick={() => navigate(`/ventas/${s.id}/editar`)} />
                    )}
                    {s.status !== 'voided' && can('sales.void') && (
                      <Button size="sm" variant="ghost" aria-label={`Anular ${s.invoice_code}`} title="Anular" icon={<Ban className="size-4 text-red-600" />} onClick={() => navigate(`/ventas/${s.id}?anular=1`)} />
                    )}
                  </RowActions>
                ) },
              ]} />
            <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm text-gray-600">
              <span>{total} ventas</span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" aria-label="Página anterior" disabled={page === 0} onClick={() => setPage((p) => p - 1)} icon={<ChevronLeft className="size-4" />} />
                <span className="tabular">{page + 1} / {pages}</span>
                <Button size="sm" variant="secondary" aria-label="Página siguiente" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} icon={<ChevronRight className="size-4" />} />
              </div>
            </div>
          </>
        )}
      </Card>
      </>}
    </>
  )
}

/** Abonos de clientes del periodo: pagos a créditos, aparte de las ventas. */
function PaymentsList({ range }: { range: DateRange }) {
  const store = useStore()
  const { can } = useAuth()
  const sym = store.currency_symbol
  const [voiding, setVoiding] = useState<{ id: string; label: string; cash: boolean } | null>(null)
  const [correcting, setCorrecting] = useState<CorrectTarget | null>(null)
  const [again, setAgain] = useState<PaymentRow | null>(null)
  const [page, setPage] = useListState('ventas.abonos.pagina', 0)
  const q = useQuery({
    queryKey: ['payments', store.store_id, 'sales-view', range.from, range.to, page],
    queryFn: () => fetchPayments(store.store_id, { status: 'all', from: range.from, to: range.to, page, pageSize: PAGE_SIZE }, store.timezone),
    placeholderData: keepPreviousData,
  })
  const total = q.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  return (
    <Card data-testid="sales-payments">
      <p className="border-b border-line px-4 py-3 text-sm text-gray-600">Pagos que hicieron los clientes a sus créditos. Suman a lo cobrado, pero no son ventas nuevas. Los anulados se ven en gris y no suman: ese dinero volvió a la deuda del cliente. Con «Volver a registrar» se cobra otra vez con un recibo nuevo, que sí se puede imprimir.</p>
      {q.isLoading ? <Spinner className="m-6" /> : q.error ? <Alert tone="error" className="m-4">{toUserMessage(q.error)}</Alert> : total === 0 ? (
        <EmptyState icon={HandCoins} title="Sin abonos" description="No hubo abonos de clientes en este periodo." />
      ) : (
        <>
          <DataTable rows={q.data?.rows ?? []} rowKey={(p) => p.id} onRowClick={(p) => { if (p.status !== 'voided') openReceipt(p.id, false) }}
            rowClassName={(p) => (p.status === 'voided' ? 'opacity-60' : undefined)}
            columns={[
              { header: 'Recibo', cell: (p) => <span className="font-medium">{p.code ?? p.offline_code ?? `R-${String(p.payment_number).padStart(6, '0')}`}</span> },
              { header: 'Fecha', cell: (p) => <span className="whitespace-nowrap text-gray-600">{formatDateTime(p.created_at, store.timezone)}</span> },
              { header: 'Cliente', cell: (p) => p.customer_name, mobile: 'title' },
              { header: 'Forma de pago', cell: (p) => PAYMENT_METHOD_LABELS[p.method] ?? p.method },
              { header: 'Monto', cell: (p) => (p.status === 'voided'
                ? <span className="whitespace-nowrap"><Badge tone="danger" data-testid="payment-voided">Anulado</Badge> <span className="text-gray-500 line-through">{formatMoney(p.amount, sym)}</span></span>
                : <span className="font-medium">{formatMoney(p.amount, sym)}</span>), align: 'right', mobile: 'value' },
              { header: '', align: 'right', cell: (p) => {
                const label = p.code ?? p.offline_code ?? `R-${String(p.payment_number).padStart(6, '0')}`
                return (
                  <RowActions>
                    {p.status !== 'voided' && <Button size="sm" variant="ghost" aria-label={`Imprimir ${label}`} title="Imprimir recibo" icon={<Printer className="size-4" />} onClick={() => openReceipt(p.id, true)} />}
                    {p.status === 'voided' && !p.local && !p.replaced && can('payments.create') && (
                      <Button size="sm" variant="ghost" aria-label={`Volver a registrar ${label}`} title="Volver a registrar este abono (recibo nuevo)" data-testid="payment-again"
                        icon={<RotateCcw className="size-4 text-emerald-700" />} onClick={() => setAgain(p)} />
                    )}
                    {p.status !== 'voided' && !p.local && can('payments.void') && can('payments.create') && (
                      <Button size="sm" variant="ghost" aria-label={`Corregir ${label}`} title="Corregir abono" icon={<Pencil className="size-4" />}
                        onClick={() => setCorrecting({ id: p.id, label, amount: Number(p.amount), method: p.method, reference: p.reference, bank_account_id: p.bank_account_id, customer_id: p.customer_id })} />
                    )}
                    {p.status !== 'voided' && !p.local && can('payments.void') && (
                      <Button size="sm" variant="ghost" aria-label={`Anular ${label}`} title="Anular abono" icon={<Ban className="size-4 text-red-600" />} onClick={() => setVoiding({ id: p.id, label, cash: p.method === 'cash' })} />
                    )}
                  </RowActions>
                )
              } },
            ]} />
          <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm text-gray-600">
            <span>{total} {total === 1 ? 'abono' : 'abonos'}</span>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="secondary" aria-label="Página anterior" disabled={page === 0} onClick={() => setPage((p) => p - 1)} icon={<ChevronLeft className="size-4" />} />
              <span className="tabular">{page + 1} / {pages}</span>
              <Button size="sm" variant="secondary" aria-label="Página siguiente" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} icon={<ChevronRight className="size-4" />} />
            </div>
          </div>
        </>
      )}
      {voiding && <VoidPaymentDialog storeId={store.store_id} paymentId={voiding.id} label={voiding.label} isCash={voiding.cash} onClose={() => setVoiding(null)} />}
      {correcting && <CorrectPaymentDialog storeId={store.store_id} payment={correcting} currency={sym} onClose={() => setCorrecting(null)} />}
      {again && <RegisterAgainDialog payment={again} onClose={() => setAgain(null)} />}
    </Card>
  )
}

function TypeBadge({ type }: { type: string }) {
  if (type === 'cash') return <Badge tone="success">Contado</Badge>
  if (type === 'credit') return <Badge tone="warning">Crédito</Badge>
  return <Badge tone="brand">Parte + crédito</Badge>
}

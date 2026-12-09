import { Fragment, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, Ban, ChevronDown, ChevronRight, Package, CheckCircle2, CreditCard, FileText, HandCoins, Pencil, PencilLine, Printer, ReceiptText, RotateCcw, Wallet } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { StatCard } from '@/components/ui/StatCard'
import { Dialog } from '@/components/ui/Dialog'
import { EmptyState } from '@/components/ui/EmptyState'
import { TextField } from '@/components/ui/Field'
import { Table, TableWrap, Td, Th, Tr } from '@/components/ui/Table'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { formatDate, formatDateTime, formatMoney, formatQty } from '@/lib/format'
import { offlineStoreId } from '@/desktop/offlineContext'
import { cn } from '@/lib/cn'
import {
  customerKeys, fetchCustomer, fetchCustomerItems, fetchOpenReceivables, fetchSaleLines, fetchPayments, fetchStatement,
  METHOD_LABEL, MOVEMENT_LABEL, paymentLabel, type PaymentResult, type PaymentRow,
} from './customers.service'
import { CorrectPaymentDialog, CustomerFormDialog, RegisterAgainDialog, RegisterPaymentDialog, VoidPaymentDialog, type CorrectTarget } from './CustomerDialogs'
import { openReceipt, openStatement, monthStart, todayIn } from './shared'
import { printVerb } from '@/desktop/platform'

type Tab = 'pendientes' | 'productos' | 'abonos' | 'estado'

export function CustomerDetailPage() {
  const { id = '' } = useParams()
  const store = useStore()
  const { can } = useAuth()
  const sym = store.currency_symbol
  const customer = useQuery({ queryKey: customerKeys.one(id), queryFn: () => fetchCustomer(id), enabled: !!id })
  const [tab, setTab] = useState<Tab>('pendientes')
  const [editing, setEditing] = useState(false)
  const [paying, setPaying] = useState(false)
  const [paid, setPaid] = useState<PaymentResult | null>(null)

  if (customer.isLoading) return <Spinner />
  if (customer.error || !customer.data) return <Alert tone="error">{toUserMessage(customer.error)}</Alert>
  const c = customer.data
  const usedPct = c.credit_limit > 0 ? Math.min(100, Math.round((c.balance / c.credit_limit) * 100)) : 0

  return (
    <>
      <Link to="/clientes" className="mb-3 inline-flex items-center gap-1 text-sm text-gray-500 hover:text-ink"><ArrowLeft className="size-4" /> Clientes</Link>
      <PageHeader
        title={c.full_name}
        description={[c.phone, c.id_number, c.address].filter(Boolean).join(' · ') || 'Sin datos de contacto'}
        actions={<>
          {(can('customers.manage') || can('credit.manage')) && <Button variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>Editar</Button>}
          {can('payments.create') && <Button icon={<HandCoins className="size-4" />} disabled={c.balance <= 0} onClick={() => setPaying(true)}>Registrar abono</Button>}
        </>}
      />
      <div className="mb-4 flex flex-wrap gap-2">
        {!c.active && <Badge>Inactivo</Badge>}
        {c.credit_blocked && <Badge tone="danger">Crédito bloqueado</Badge>}
        {c.is_overdue && <Badge tone="warning">En mora desde {formatDate(`${c.oldest_due_date}T12:00:00Z`, store.timezone)}</Badge>}
      </div>
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Saldo pendiente" value={formatMoney(c.balance, sym)} icon={Wallet} tone="brand" hint={`${c.open_invoices} facturas pendientes`} />
        <StatCard label="Vencido" value={formatMoney(c.overdue_amount, sym)} icon={AlertTriangle} tone={c.overdue_amount > 0 ? 'warning' : 'default'} />
        <StatCard label="Límite de crédito" value={c.credit_limit > 0 ? formatMoney(c.credit_limit, sym) : 'Solo contado'} icon={CreditCard}
          hint={c.credit_limit > 0 ? `${usedPct}% utilizado · ${c.credit_days ? `${c.credit_days} días` : 'plazo general'}` : undefined} />
        <StatCard label="Disponible" value={formatMoney(c.available_credit, sym)} icon={CheckCircle2} />
      </div>

      <div role="tablist" aria-label="Información del cliente" className="mb-4 flex max-w-full overflow-x-auto"><div className="inline-flex rounded-lg border border-line bg-white p-1">
        {([['pendientes', 'Facturas pendientes', ReceiptText], ['productos', 'Productos que llevó', Package], ['abonos', 'Abonos', HandCoins], ['estado', 'Estado de cuenta', FileText]] as const).map(([key, label, Icon]) => (
          <button key={key} role="tab" aria-selected={tab === key} type="button" onClick={() => setTab(key)}
            className={cn('flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium', tab === key ? 'bg-ink text-white' : 'text-gray-600 hover:bg-mist')}>
            <Icon className="size-4" aria-hidden="true" /> {label}
          </button>
        ))}
      </div></div>
      {tab === 'pendientes' && <OpenInvoices customerId={c.id} />}
      {tab === 'productos' && <ProductsTab customerId={c.id} />}
      {tab === 'abonos' && <PaymentsTab customerId={c.id} />}
      {tab === 'estado' && <StatementTab customerId={c.id} />}

      {editing && <CustomerFormDialog storeId={store.store_id} customer={c} onClose={() => setEditing(false)} />}
      {paying && (
        <RegisterPaymentDialog storeId={store.store_id} customer={c} currency={sym} timeZone={store.timezone}
          onClose={() => setPaying(false)} onDone={(r) => { setPaying(false); setPaid(r) }} />
      )}
      {paid && (
        <Dialog open size="sm" title="Abono registrado" onClose={() => setPaid(null)}
          footer={<>
            <Button variant="secondary" icon={<Printer className="size-4" />} onClick={() => openReceipt(paid.payment_id)}>{printVerb()} recibo</Button>
            <Button onClick={() => setPaid(null)}>Listo</Button>
          </>}>
          <div className="space-y-2 text-center">
            <CheckCircle2 className="mx-auto size-12 text-emerald-600" aria-hidden="true" />
            <p className="text-lg font-semibold">Recibo {paymentLabel(paid)}</p>
            {paid.code && <Alert tone="info">Cobrado sin internet: se enviará solo al volver la conexión.</Alert>}
            {paid.existing && <Alert tone="info">Este abono ya se había registrado; no se duplicó.</Alert>}
            <p className="text-sm text-gray-600">Nuevo saldo: <span className="font-semibold">{formatMoney(paid.balance_after, sym)}</span></p>
          </div>
        </Dialog>
      )}
    </>
  )
}

function OpenInvoices({ customerId }: { customerId: string }) {
  const store = useStore()
  const sym = store.currency_symbol
  const recs = useQuery({ queryKey: ['customer-detail', customerId, 'open'], queryFn: () => fetchOpenReceivables(customerId) })
  const today = todayIn(store.timezone)
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const online = !offlineStoreId()
  if (recs.isLoading) return <Spinner />
  if (recs.error) return <Alert tone="error">{toUserMessage(recs.error)}</Alert>
  if (!recs.data?.length) return <Card><EmptyState icon={CheckCircle2} title="Sin facturas pendientes" description="El cliente no tiene deudas abiertas." /></Card>
  return (
    <Card>
      <TableWrap>
        <Table>
          <thead><tr><Th>Factura</Th><Th>Fecha</Th><Th>Vence</Th><Th className="text-right">Monto</Th><Th className="text-right">Abonado</Th><Th className="text-right">Saldo</Th><Th /></tr></thead>
          <tbody>
            {recs.data.map((r) => {
              const overdue = !!r.due_date && r.due_date < today
              const sid = r.sale_id
              const isOpen = !!sid && open.has(sid)
              return (
                <Fragment key={r.id}>
                <Tr>
                  <Td className="whitespace-nowrap"><Link to={`/ventas/${r.sale_id}`} className="font-medium hover:underline">{r.invoice_code}</Link></Td>
                  <Td className="whitespace-nowrap text-gray-600">{formatDate(r.created_at, store.timezone)}</Td>
                  <Td className="whitespace-nowrap">{r.due_date ? <span className={overdue ? 'font-medium text-red-600' : ''}>{formatDate(`${r.due_date}T12:00:00Z`, store.timezone)}{overdue ? ' · vencida' : ''}</span> : '—'}</Td>
                  <Td className="whitespace-nowrap text-right tabular">{formatMoney(r.original_amount, sym)}</Td>
                  <Td className="whitespace-nowrap text-right tabular">{r.paid_amount > 0 ? formatMoney(r.paid_amount, sym) : '—'}</Td>
                  <Td className="whitespace-nowrap text-right font-semibold tabular">{formatMoney(r.balance, sym)}</Td>
                  <Td className="whitespace-nowrap text-right">
                    {online && sid && (
                      <Button size="sm" variant="ghost" icon={isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />} data-testid="invoice-items-toggle"
                        onClick={() => setOpen((cur) => { const n = new Set(cur); if (n.has(sid)) n.delete(sid); else n.add(sid); return n })}>
                        {isOpen ? 'Ocultar' : 'Ver productos'}
                      </Button>
                    )}
                  </Td>
                </Tr>
                {isOpen && sid && <Tr><Td colSpan={7} className="bg-mist/60 p-0"><SaleLines customerId={customerId} saleId={sid} /></Td></Tr>}
                </Fragment>
              )
            })}
          </tbody>
        </Table>
      </TableWrap>
    </Card>
  )
}

/** Productos de una factura, debajo de su fila. */
function SaleLines({ customerId, saleId }: { customerId: string; saleId: string }) {
  const store = useStore()
  const sym = store.currency_symbol
  const q = useQuery({ queryKey: ['sale-lines', customerId, saleId], queryFn: () => fetchSaleLines(customerId, saleId) })
  if (q.isLoading) return <div className="p-3"><Spinner /></div>
  if (q.error) return <div className="p-3"><Alert tone="error">{toUserMessage(q.error)}</Alert></div>
  return (
    <ul className="divide-y divide-line px-4 py-1 text-sm" data-testid="invoice-items">
      {(q.data ?? []).map((l) => (
        <li key={l.line_no} className="flex items-baseline justify-between gap-3 py-1.5">
          <span className="min-w-0"><span className="font-medium">{formatQty(l.quantity)} {l.unit_name}</span> · {l.product_name} <span className="text-xs text-gray-500">a {formatMoney(l.unit_price, sym)}</span></span>
          <span className="shrink-0 tabular">{formatMoney(l.line_total, sym)}</span>
        </li>
      ))}
    </ul>
  )
}

/** Lo que se ha llevado el cliente: resumen por producto y detalle por factura. */
function ProductsTab({ customerId }: { customerId: string }) {
  const store = useStore()
  const { can } = useAuth()
  const sym = store.currency_symbol
  const [onlyCredit, setOnlyCredit] = useState(true)
  const [view, setView] = useState<'resumen' | 'facturas'>('resumen')
  const offline = !!offlineStoreId()
  const q = useQuery({ queryKey: ['customer-items', customerId, onlyCredit], queryFn: () => fetchCustomerItems(customerId, onlyCredit), enabled: !offline })
  if (offline) return <Alert tone="info">Para ver los productos que llevó el cliente se necesita internet.</Alert>
  const byInvoice = new Map<string, typeof q.data extends undefined ? never : NonNullable<typeof q.data>['lines']>()
  for (const l of q.data?.lines ?? []) byInvoice.set(l.sale_id, [...(byInvoice.get(l.sale_id) ?? []), l])
  const grand = (q.data?.summary ?? []).reduce((a, x) => a + x.total, 0)
  return (
    <div className="space-y-4" data-testid="customer-products">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-line bg-white p-1" role="radiogroup" aria-label="Qué facturas">
          {([[true, 'Al crédito'], [false, 'Todas sus compras']] as const).map(([v, label]) => (
            <button key={label} type="button" role="radio" aria-checked={onlyCredit === v} onClick={() => setOnlyCredit(v)}
              className={cn('rounded-md px-3 py-1.5 text-sm font-medium', onlyCredit === v ? 'bg-ink text-white' : 'text-gray-600 hover:bg-mist')}>{label}</button>
          ))}
        </div>
        <div className="inline-flex rounded-lg border border-line bg-white p-1" role="radiogroup" aria-label="Cómo verlo">
          {([['resumen', 'Resumen por producto'], ['facturas', 'Por factura']] as const).map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={view === v} onClick={() => setView(v)} data-testid={`items-view-${v}`}
              className={cn('rounded-md px-3 py-1.5 text-sm font-medium', view === v ? 'bg-ink text-white' : 'text-gray-600 hover:bg-mist')}>{label}</button>
          ))}
        </div>
      </div>
      {!can({ anyOf: ['sales.view_all', 'customers.view_items'] }) && <Alert tone="info">Solo aparecen las ventas que usted hizo. El administrador puede darle permiso para ver todas.</Alert>}
      {q.isLoading ? <Spinner /> : q.error ? <Alert tone="error">{toUserMessage(q.error)}</Alert> : !q.data?.sales.length ? (
        <Card><EmptyState icon={Package} title={onlyCredit ? 'No ha llevado nada al crédito' : 'Todavía no tiene compras'} description="Aquí aparecerán los productos de sus facturas." /></Card>
      ) : view === 'resumen' ? (
        <Card>
          <TableWrap>
            <Table>
              <thead><tr><Th>Producto</Th><Th className="text-right">Cantidad</Th><Th className="text-right">Facturas</Th><Th>Última vez</Th><Th className="text-right">Total</Th></tr></thead>
              <tbody>
                {q.data.summary.map((x) => (
                  <Tr key={x.key}>
                    <Td><Link to={`/productos/${x.product_id}`} className="font-medium hover:underline">{x.product_name}</Link></Td>
                    <Td className="whitespace-nowrap text-right tabular">{formatQty(x.quantity)} {x.unit_name}</Td>
                    <Td className="text-right tabular">{x.invoices}</Td>
                    <Td className="whitespace-nowrap text-gray-600">{formatDate(x.last_at, store.timezone)}</Td>
                    <Td className="whitespace-nowrap text-right font-semibold tabular">{formatMoney(x.total, sym)}</Td>
                  </Tr>
                ))}
                <Tr><Td colSpan={4} className="font-semibold">Total ({q.data.sales.length} factura{q.data.sales.length === 1 ? '' : 's'})</Td><Td className="text-right font-bold tabular">{formatMoney(grand, sym)}</Td></Tr>
              </tbody>
            </Table>
          </TableWrap>
        </Card>
      ) : (
        <div className="space-y-3">
          {q.data.sales.map((s) => (
            <Card key={s.id}>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
                <p className="text-sm"><Link to={`/ventas/${s.id}`} className="font-semibold hover:underline">{s.invoice_code}</Link> <span className="text-gray-500">· {formatDate(s.created_at, store.timezone)}</span>
                  {s.credit_amount > 0 && <Badge tone="warning" className="ml-2">Crédito {formatMoney(s.credit_amount, sym)}</Badge>}</p>
                <p className="text-sm font-semibold tabular">{formatMoney(s.total, sym)}</p>
              </div>
              <ul className="divide-y divide-line px-4 py-1 text-sm">
                {(byInvoice.get(s.id) ?? []).map((l, i) => (
                  <li key={i} className="flex items-baseline justify-between gap-3 py-1.5">
                    <span className="min-w-0"><span className="font-medium">{formatQty(l.quantity)} {l.unit_name}</span> · {l.product_name} <span className="text-xs text-gray-500">a {formatMoney(l.unit_price, sym)}</span></span>
                    <span className="shrink-0 tabular">{formatMoney(l.line_total, sym)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
      {(q.data?.sales.length ?? 0) >= 300 && <p className="text-xs text-gray-500">Se muestran las 300 facturas más recientes.</p>}
    </div>
  )
}

export function PaymentsTab({ customerId }: { customerId?: string }) {
  const store = useStore()
  const { can } = useAuth()
  const sym = store.currency_symbol
  const [page, setPage] = useState(0)
  const [voiding, setVoiding] = useState<{ id: string; label: string; cash: boolean } | null>(null)
  const [correcting, setCorrecting] = useState<CorrectTarget | null>(null)
  const [again, setAgain] = useState<PaymentRow | null>(null)
  const filters = { customerId, status: 'all' as const, from: '', to: '', page, pageSize: 25 }
  const pays = useQuery({
    queryKey: ['payments', store.store_id, filters],
    queryFn: () => fetchPayments(store.store_id, filters, store.timezone),
    placeholderData: keepPreviousData,
  })
  if (pays.isLoading) return <Spinner />
  if (pays.error) return <Alert tone="error">{toUserMessage(pays.error)}</Alert>
  const total = pays.data?.total ?? 0
  if (total === 0) return <Card><EmptyState icon={HandCoins} title="Sin abonos" description="Aún no se han registrado abonos." /></Card>
  const pages = Math.max(1, Math.ceil(total / 25))
  return (
    <Card>
      <TableWrap>
        <Table>
          <thead><tr><Th>Recibo</Th><Th>Fecha</Th>{!customerId && <Th>Cliente</Th>}<Th>Forma</Th><Th className="text-right">Monto</Th><Th className="text-right">Saldo después</Th><Th>Estado</Th><Th className="text-right">Acciones</Th></tr></thead>
          <tbody>
            {pays.data?.rows.map((p) => {
              const label = paymentLabel(p)
              return (
                <Tr key={p.id}>
                  <Td className="font-medium">{label}</Td>
                  <Td className="whitespace-nowrap text-gray-600">{formatDateTime(p.created_at, store.timezone)}</Td>
                  {!customerId && <Td><Link to={`/clientes/${p.customer_id}`} className="hover:underline">{p.customer_name}</Link></Td>}
                  <Td>{METHOD_LABEL[p.method] ?? p.method}{p.reference ? <span className="block text-xs text-gray-500">{p.reference}</span> : null}</Td>
                  <Td className={cn('whitespace-nowrap text-right font-medium tabular', p.status === 'voided' && 'text-gray-400 line-through')}>{formatMoney(p.amount, sym)}</Td>
                  <Td className="whitespace-nowrap text-right tabular">{formatMoney(p.balance_after, sym)}</Td>
                  <Td>{p.status === 'voided' ? (p.void_reason?.startsWith('Corregido:') ? <Badge tone="neutral">Corregido</Badge> : <Badge tone="danger">Anulado</Badge>)
                    : p.replaces_payment_id ? <Badge tone="success">Aplicado · reemplaza un anulado</Badge> : p.local ? <Badge tone="warning">Sin internet</Badge> : <Badge tone="success">Aplicado</Badge>}</Td>
                  <Td className="whitespace-nowrap text-right">
                    {p.status !== 'voided' && <Button size="sm" variant="ghost" aria-label={`${printVerb()} recibo ${label}`} icon={<Printer className="size-4" />} onClick={() => openReceipt(p.id)} />}
                    {p.status === 'voided' && !p.local && !p.replaced && can('payments.create') && (
                      <Button size="sm" variant="ghost" aria-label={`Volver a registrar ${label}`} title="Volver a registrar este abono (recibo nuevo)" icon={<RotateCcw className="size-4 text-emerald-700" />} onClick={() => setAgain(p)} />
                    )}
                    {p.status === 'applied' && !p.local && can('payments.void') && can('payments.create') && (
                      <Button size="sm" variant="ghost" aria-label={`Corregir ${label}`} icon={<PencilLine className="size-4" />}
                        onClick={() => setCorrecting({ id: p.id, label, amount: Number(p.amount), method: p.method, reference: p.reference, bank_account_id: p.bank_account_id, customer_id: p.customer_id })} />
                    )}
                    {p.status === 'applied' && !p.local && can('payments.void') && (
                      <Button size="sm" variant="ghost" aria-label={`Anular ${label}`} icon={<Ban className="size-4 text-red-600" />} onClick={() => setVoiding({ id: p.id, label, cash: p.method === 'cash' })} />
                    )}
                  </Td>
                </Tr>
              )
            })}
          </tbody>
        </Table>
      </TableWrap>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 border-t border-line px-4 py-3 text-sm">
          <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage((x) => x - 1)}>Anterior</Button>
          <span className="tabular">{page + 1} / {pages}</span>
          <Button size="sm" variant="secondary" disabled={page + 1 >= pages} onClick={() => setPage((x) => x + 1)}>Siguiente</Button>
        </div>
      )}
      {voiding && <VoidPaymentDialog storeId={store.store_id} paymentId={voiding.id} label={voiding.label} isCash={voiding.cash} onClose={() => setVoiding(null)} />}
      {correcting && <CorrectPaymentDialog storeId={store.store_id} payment={correcting} currency={sym} onClose={() => setCorrecting(null)} />}
      {again && <RegisterAgainDialog payment={again} onClose={() => setAgain(null)} />}
    </Card>
  )
}

function StatementTab({ customerId }: { customerId: string }) {
  const store = useStore()
  const sym = store.currency_symbol
  const [from, setFrom] = useState(() => monthStart(store.timezone))
  const [to, setTo] = useState(() => todayIn(store.timezone))
  const st = useQuery({
    queryKey: ['customer-detail', customerId, 'statement', from, to],
    queryFn: () => fetchStatement(customerId, from, to, store.timezone),
    placeholderData: keepPreviousData,
  })
  return (
    <Card>
      <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
        <TextField label="Desde" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        <TextField label="Hasta" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        <Button variant="secondary" icon={<Printer className="size-4" />} onClick={() => openStatement(customerId, from, to)}>{printVerb()} estado de cuenta</Button>
      </div>
      {st.isLoading ? <Spinner className="m-6" /> : st.error ? <Alert tone="error" className="m-4">{toUserMessage(st.error)}</Alert> : st.data && (
        <>
          <TableWrap>
            <Table>
              <thead><tr><Th>Fecha</Th><Th>Documento</Th><Th>Concepto</Th><Th className="text-right">Cargo</Th><Th className="text-right">Abono</Th><Th className="text-right">Saldo</Th></tr></thead>
              <tbody>
                <Tr><Td colSpan={5} className="font-medium">Saldo inicial</Td><Td className="text-right font-medium tabular">{formatMoney(st.data.opening, sym)}</Td></Tr>
                {st.data.lines.map((l) => (
                  <Tr key={l.id}>
                    <Td className="whitespace-nowrap text-gray-600">{formatDateTime(l.created_at, store.timezone)}</Td>
                    <Td className="whitespace-nowrap">{l.sale_id ? <Link to={`/ventas/${l.sale_id}`} className="hover:underline">{l.document}</Link> : l.document}</Td>
                    <Td>{MOVEMENT_LABEL[l.movement_type] ?? l.movement_type}</Td>
                    <Td className="whitespace-nowrap text-right tabular">{l.amount > 0 ? formatMoney(l.amount, sym) : ''}</Td>
                    <Td className="whitespace-nowrap text-right tabular">{l.amount < 0 ? formatMoney(-l.amount, sym) : ''}</Td>
                    <Td className="whitespace-nowrap text-right tabular">{formatMoney(l.balance_after, sym)}</Td>
                  </Tr>
                ))}
                {st.data.lines.length === 0 && <Tr><Td colSpan={6} className="text-center text-gray-500">Sin movimientos en el período.</Td></Tr>}
              </tbody>
              <tfoot>
                <tr className="bg-mist font-semibold">
                  <Td colSpan={3}>Saldo final</Td>
                  <Td className="text-right tabular">{formatMoney(st.data.charges, sym)}</Td>
                  <Td className="text-right tabular">{formatMoney(st.data.credits, sym)}</Td>
                  <Td className="text-right tabular">{formatMoney(st.data.closing, sym)}</Td>
                </tr>
              </tfoot>
            </Table>
          </TableWrap>
        </>
      )}
    </Card>
  )
}

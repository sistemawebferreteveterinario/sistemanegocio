import { useDeferredValue, useState } from 'react'
import { Link } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, HandCoins, Printer, ReceiptText, Search, Users, Wallet } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { StatCard } from '@/components/ui/StatCard'
import { Dialog } from '@/components/ui/Dialog'
import { EmptyState } from '@/components/ui/EmptyState'
import { SelectField, TextField } from '@/components/ui/Field'
import { Table, TableWrap, Td, Th, Tr } from '@/components/ui/Table'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { useListState } from '@/lib/useListState'
import { toUserMessage } from '@/lib/errors'
import { formatDate, formatMoney } from '@/lib/format'
import { cn } from '@/lib/cn'
import { customerKeys, fetchCustomers, fetchPortfolio, paymentLabel, type Customer, type CustomerFilters, type PaymentResult } from './customers.service'
import { RegisterPaymentDialog } from './CustomerDialogs'
import { PaymentsTab } from './CustomerDetailPage'
import { openReceipt } from './shared'
import { printVerb } from '@/desktop/platform'

export function CreditsPage() {
  const store = useStore()
  const { can } = useAuth()
  const sym = store.currency_symbol
  const [tab, setTab] = useListState<'cartera' | 'abonos'>('creditos.pestana', 'cartera')
  const [search, setSearch] = useListState('creditos.buscar', '')
  const [debt, setDebt] = useListState<CustomerFilters['debt']>('creditos.deuda', 'with_balance')
  const [paying, setPaying] = useState<Customer | null>(null)
  const [paid, setPaid] = useState<PaymentResult | null>(null)
  const deferred = useDeferredValue(search)
  const portfolio = useQuery({ queryKey: ['portfolio', store.store_id], queryFn: () => fetchPortfolio(store.store_id) })
  const filters: CustomerFilters = { search: deferred, status: 'all', debt, page: 0, pageSize: 200 }
  const list = useQuery({
    queryKey: [...customerKeys.all(store.store_id), 'credits', filters],
    queryFn: () => fetchCustomers(store.store_id, filters),
    placeholderData: keepPreviousData,
    enabled: tab === 'cartera',
  })

  return (
    <>
      <PageHeader title="Créditos y abonos" description="Cuentas por cobrar, mora y recibos de abono." />
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="Por cobrar" value={formatMoney(portfolio.data?.total ?? 0, sym)} icon={Wallet} tone="brand" loading={portfolio.isLoading} />
        <StatCard label="Vencido" value={formatMoney(portfolio.data?.overdue ?? 0, sym)} icon={AlertTriangle} tone={(portfolio.data?.overdue ?? 0) > 0 ? 'warning' : 'default'} loading={portfolio.isLoading} />
        <StatCard label="Clientes con saldo" value={portfolio.data?.customers ?? 0} icon={Users} loading={portfolio.isLoading} />
      </div>
      {portfolio.error && <Alert tone="error" className="mb-4">{toUserMessage(portfolio.error)}</Alert>}

      <div role="tablist" aria-label="Secciones" className="mb-4 flex max-w-full overflow-x-auto"><div className="inline-flex rounded-lg border border-line bg-white p-1">
        {([['cartera', 'Cuentas por cobrar', ReceiptText], ['abonos', 'Abonos recibidos', HandCoins]] as const).map(([key, label, Icon]) => (
          <button key={key} role="tab" aria-selected={tab === key} type="button" onClick={() => setTab(key)}
            className={cn('flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium', tab === key ? 'bg-ink text-white' : 'text-gray-600 hover:bg-mist')}>
            <Icon className="size-4" aria-hidden="true" /> {label}
          </button>
        ))}
      </div></div>

      {tab === 'abonos' ? <PaymentsTab /> : (
        <>
          <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-2">
            <div className="relative">
              <TextField label="Buscar cliente" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nombre, teléfono o cédula" className="pl-9" />
              <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-gray-400" aria-hidden="true" />
            </div>
            <SelectField label="Mostrar" value={debt} onChange={(e) => setDebt(e.target.value as CustomerFilters['debt'])}>
              <option value="with_balance">Todos los que deben</option><option value="overdue">Solo en mora</option>
            </SelectField>
          </Card>
          <Card>
            {list.isLoading ? <Spinner className="m-6" /> : list.error ? <Alert tone="error" className="m-4">{toUserMessage(list.error)}</Alert> : (list.data?.total ?? 0) === 0 ? (
              <EmptyState icon={CheckCircle2} title={debt === 'overdue' ? 'Sin clientes en mora' : 'Sin cuentas por cobrar'} description="No hay saldos pendientes con estos filtros." />
            ) : (
              <TableWrap>
                <Table>
                  <thead><tr><Th>Cliente</Th><Th className="text-right">Facturas</Th><Th>Vence la más antigua</Th><Th className="text-right">Vencido</Th><Th className="text-right">Saldo</Th><Th className="text-right">Acción</Th></tr></thead>
                  <tbody>
                    {list.data?.rows.map((c) => (
                      <Tr key={c.id}>
                        <Td>
                          <Link to={`/clientes/${c.id}`} className="font-medium hover:underline">{c.full_name}</Link>
                          <span className="block text-xs text-gray-500">{c.phone ?? ''}{c.credit_blocked && <Badge tone="danger" className="ml-1">Bloqueado</Badge>}</span>
                        </Td>
                        <Td className="text-right tabular">{c.open_invoices}</Td>
                        <Td className={cn('whitespace-nowrap', c.is_overdue && 'font-medium text-red-600')}>{c.oldest_due_date ? formatDate(`${c.oldest_due_date}T12:00:00Z`, store.timezone) : '—'}</Td>
                        <Td className="whitespace-nowrap text-right tabular">{c.overdue_amount > 0 ? <span className="font-medium text-red-600">{formatMoney(c.overdue_amount, sym)}</span> : '—'}</Td>
                        <Td className="whitespace-nowrap text-right font-semibold tabular">{formatMoney(c.balance, sym)}</Td>
                        <Td className="text-right">
                          {can('payments.create') && <Button size="sm" variant="secondary" icon={<HandCoins className="size-4" />} onClick={() => setPaying(c)}>Abonar</Button>}
                        </Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </TableWrap>
            )}
          </Card>
        </>
      )}
      {paying && (
        <RegisterPaymentDialog storeId={store.store_id} customer={paying} currency={sym} timeZone={store.timezone}
          onClose={() => setPaying(null)} onDone={(r) => { setPaying(null); setPaid(r) }} />
      )}
      {paid && (
        <Dialog open size="sm" title="Abono registrado" onClose={() => setPaid(null)}
          footer={<><Button variant="secondary" icon={<Printer className="size-4" />} onClick={() => openReceipt(paid.payment_id)}>{printVerb()} recibo</Button><Button onClick={() => setPaid(null)}>Listo</Button></>}>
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

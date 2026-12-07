import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowDownRight, ArrowUpRight, Boxes, ClipboardList, CreditCard, HandCoins, Package, PackagePlus,
  ShoppingCart, TrendingUp, Truck, UserPlus, Users, Wallet, type LucideIcon,
} from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { StatCard } from '@/components/ui/StatCard'
import { Card, CardHeader } from '@/components/ui/Card'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { EmptyState } from '@/components/ui/EmptyState'
import { Spinner } from '@/components/ui/Spinner'
import { CURRENT_PHASE } from '@/components/layout/navigation'
import { useAuth, useStore } from '@/features/auth/useAuth'
import type { Permission } from '@/features/auth/permissions'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney, formatQty } from '@/lib/format'
import { fetchDashboardSummary, fetchLowStock, fetchRecentMovements, fetchRecentPayments, fetchRecentSales } from './dashboard.service'
import { MOVEMENT_LABELS, PAYMENT_METHOD_LABELS, SALE_TYPE_LABELS } from './labels'

interface QuickAction { label: string; icon: LucideIcon; need: Permission; phase: number; to?: string }
const QUICK_ACTIONS: QuickAction[] = [
  { label: 'Nueva venta', icon: ShoppingCart, need: 'sales.create', phase: 3, to: '/pos' },
  { label: 'Registrar producto', icon: PackagePlus, need: 'products.manage', phase: 2, to: '/productos/nuevo' },
  { label: 'Registrar compra', icon: Truck, need: 'purchases.manage', phase: 5, to: '/compras/nueva' },
  { label: 'Registrar cliente', icon: UserPlus, need: 'customers.manage', phase: 4, to: '/clientes?nuevo=1' },
  { label: 'Registrar abono', icon: HandCoins, need: 'payments.create', phase: 4, to: '/creditos' },
  { label: 'Consultar inventario', icon: Boxes, need: 'products.view', phase: 2, to: '/inventario' },
]

export function DashboardPage() {
  const store = useStore()
  const { can, context } = useAuth()
  const sym = store.currency_symbol
  const summary = useQuery({ queryKey: ['dashboard', store.store_id], queryFn: () => fetchDashboardSummary(store.store_id), refetchInterval: 60_000 })
  const firstName = (context?.profile?.full_name ?? '').split(' ')[0]
  const s = summary.data

  return (
    <>
      <PageHeader
        title={firstName ? `Hola, ${firstName}` : 'Panel principal'}
        description={`${store.store_name} · ${new Intl.DateTimeFormat('es-NI', { dateStyle: 'full', timeZone: store.timezone }).format(new Date())}`}
      />

      {summary.error && <Alert tone="error" className="mb-6">{toUserMessage(summary.error)}</Alert>}

      <section aria-label="Indicadores" className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4 [&>:first-child]:col-span-2 sm:[&>:first-child]:col-span-1">
        <StatCard
          tone="brand"
          label={s?.scope === 'own' ? 'Lo que cobré hoy' : 'Cobrado hoy'}
          icon={ShoppingCart}
          loading={summary.isLoading}
          value={formatMoney(s ? s.sales_today_cash + s.payments_today : undefined, sym)}
          hint={s ? `Contado ${formatMoney(s.sales_today_cash, sym)} + abonos ${formatMoney(s.payments_today, sym)} · ${s.sales_today_count} ${s.sales_today_count === 1 ? 'venta' : 'ventas'}` : undefined}
        />
        <StatCard label={s?.scope === 'own' ? 'Mi crédito de hoy' : 'Vendido al crédito hoy'} icon={CreditCard} loading={summary.isLoading}
          value={formatMoney(s?.sales_today_credit, sym)} hint="Aparte: suma a lo cobrado cuando el cliente abona" />
        {s?.financials_visible !== false && (
          <>
            <StatCard label="Cobrado del mes" icon={TrendingUp} loading={summary.isLoading}
              value={formatMoney(s?.sales_month_cash != null ? s.sales_month_cash + (s.payments_month ?? 0) : s?.sales_month_total, sym)}
              hint={s?.sales_month_cash != null ? `Contado ${formatMoney(s.sales_month_cash, sym)} + abonos ${formatMoney(s.payments_month ?? 0, sym)} · al crédito ${formatMoney(s.sales_month_credit ?? 0, sym)}` : undefined} />
            <StatCard label="Ganancia cobrada (mes)" icon={Wallet} loading={summary.isLoading} value={formatMoney(s?.profit_month_estimate, sym)}
              hint={s?.profit_today != null ? `Hoy ${formatMoney(s.profit_today, sym)} · el crédito suma al abonar` : 'El crédito suma cuando el cliente abona'} />
            <StatCard label="Compras del mes" icon={Truck} loading={summary.isLoading} value={formatMoney(s?.purchases_month_total, sym)} />
          </>
        )}
        {s?.receivables_total !== null && (
          <StatCard label="Créditos pendientes" icon={CreditCard} loading={summary.isLoading} value={formatMoney(s?.receivables_total, sym)} hint="Saldo total por cobrar" />
        )}
        <StatCard label="Clientes" icon={Users} loading={summary.isLoading} value={formatQty(s?.customers_count)} hint="Activos" />
        <StatCard label="Productos" icon={Package} loading={summary.isLoading} value={formatQty(s?.products_count)} hint="Activos" />
        <StatCard
          label="Inventario bajo"
          icon={AlertTriangle}
          tone={s && s.low_stock_count > 0 ? 'warning' : 'default'}
          loading={summary.isLoading}
          value={formatQty(s?.low_stock_count)}
          hint="En o bajo el mínimo"
        />
      </section>

      <section aria-label="Accesos rápidos" className="mt-8">
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-gray-500">Accesos rápidos</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {QUICK_ACTIONS.filter((a) => can(a.need)).map((a) => {
            const Icon = a.icon
            const ready = a.phase <= CURRENT_PHASE
            if (ready && a.to) {
              return (
                <Link
                  key={a.label}
                  to={a.to}
                  className="flex flex-col items-start gap-3 rounded-xl border border-line bg-white p-4 text-left text-ink shadow-[var(--shadow-card)] transition-colors hover:border-ink"
                >
                  <span className="rounded-lg bg-brand p-2 text-ink"><Icon className="size-5" aria-hidden="true" /></span>
                  <span className="text-sm font-medium">{a.label}</span>
                </Link>
              )
            }
            return (
              <div
                key={a.label}
                aria-disabled={!ready}
                title={ready ? undefined : `Disponible en la Fase ${a.phase}`}
                className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-line bg-white/60 p-4 text-left text-gray-400"
              >
                <span className="rounded-lg bg-mist p-2"><Icon className="size-5" aria-hidden="true" /></span>
                <span className="text-sm font-medium">{a.label}</span>
                {!ready && <Badge>Fase {a.phase}</Badge>}
              </div>
            )
          })}
        </div>
      </section>

      <section className="mt-8 grid gap-6 lg:grid-cols-2">
        {can({ anyOf: ['sales.create', 'sales.view_all'] }) && <RecentSales storeId={store.store_id} sym={sym} tz={store.timezone} />}
        {can('products.view') && <LowStock storeId={store.store_id} />}
        {can('inventory.view') && <RecentMovements storeId={store.store_id} tz={store.timezone} />}
        {can('customers.view') && <RecentPayments storeId={store.store_id} sym={sym} tz={store.timezone} />}
      </section>
    </>
  )
}

function ListCard({ title, icon, loading, error, empty, children }: { title: string; icon: LucideIcon; loading: boolean; error: unknown; empty: boolean; children: ReactNode }) {
  return (
    <Card>
      <CardHeader title={title} />
      {loading ? (
        <div className="p-6"><Spinner /></div>
      ) : error ? (
        <div className="p-4"><Alert tone="error">{toUserMessage(error)}</Alert></div>
      ) : empty ? (
        <EmptyState icon={icon} title="Sin registros todavía" />
      ) : (
        <ul className="divide-y divide-line">{children}</ul>
      )}
    </Card>
  )
}

function RecentSales({ storeId, sym, tz }: { storeId: string; sym: string; tz: string }) {
  const q = useQuery({ queryKey: ['dashboard', 'sales', storeId], queryFn: () => fetchRecentSales(storeId) })
  return (
    <ListCard title="Últimas ventas" icon={ClipboardList} loading={q.isLoading} error={q.error} empty={(q.data?.length ?? 0) === 0}>
      {q.data?.map((s) => (
        <li key={s.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
          <div className="min-w-0">
            <p className="font-medium">{s.invoice_code} <span className="font-normal text-gray-500">· {s.customer?.full_name ?? 'Cliente general'}</span></p>
            <p className="text-xs text-gray-500">{formatDateTime(s.created_at, tz)}</p>
          </div>
          <div className="text-right">
            <p className={`font-semibold tabular ${s.status === 'voided' ? 'text-gray-400 line-through' : ''}`}>{formatMoney(s.total, sym)}</p>
            <Badge tone={s.status === 'voided' ? 'danger' : s.sale_type === 'credit' ? 'warning' : 'success'}>
              {s.status === 'voided' ? 'Anulada' : SALE_TYPE_LABELS[s.sale_type] ?? s.sale_type}
            </Badge>
          </div>
        </li>
      ))}
    </ListCard>
  )
}

function LowStock({ storeId }: { storeId: string }) {
  const q = useQuery({ queryKey: ['dashboard', 'low-stock', storeId], queryFn: () => fetchLowStock(storeId) })
  return (
    <ListCard title="Productos con inventario bajo" icon={Boxes} loading={q.isLoading} error={q.error} empty={(q.data?.length ?? 0) === 0}>
      {q.data?.map((p) => (
        <li key={p.product_id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
          <div className="min-w-0">
            <p className="truncate font-medium">{p.name}</p>
            <p className="text-xs text-gray-500">{p.sku} · mínimo {formatQty(p.min_stock)} {p.base_unit_symbol}</p>
          </div>
          <Badge tone="warning">{formatQty(p.quantity)} {p.base_unit_symbol}</Badge>
        </li>
      ))}
    </ListCard>
  )
}

function RecentMovements({ storeId, tz }: { storeId: string; tz: string }) {
  const q = useQuery({ queryKey: ['dashboard', 'movements', storeId], queryFn: () => fetchRecentMovements(storeId) })
  return (
    <ListCard title="Últimos movimientos de inventario" icon={Boxes} loading={q.isLoading} error={q.error} empty={(q.data?.length ?? 0) === 0}>
      {q.data?.map((m) => {
        const inbound = m.quantity > 0
        const Icon = inbound ? ArrowUpRight : ArrowDownRight
        return (
          <li key={m.id} className="flex items-center gap-3 px-5 py-3 text-sm">
            <span className={`rounded-md p-1 ${inbound ? 'bg-emerald-50 text-emerald-600' : 'bg-red-50 text-red-600'}`}><Icon className="size-4" /></span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{m.product?.name ?? '—'}</p>
              <p className="text-xs text-gray-500">{MOVEMENT_LABELS[m.movement_type] ?? m.movement_type} · {formatDateTime(m.created_at, tz)}</p>
            </div>
            <span className="font-semibold tabular">{inbound ? '+' : ''}{formatQty(m.quantity)} {m.product?.base_unit?.symbol}</span>
          </li>
        )
      })}
    </ListCard>
  )
}

function RecentPayments({ storeId, sym, tz }: { storeId: string; sym: string; tz: string }) {
  const q = useQuery({ queryKey: ['dashboard', 'payments', storeId], queryFn: () => fetchRecentPayments(storeId) })
  return (
    <ListCard title="Últimos abonos recibidos" icon={HandCoins} loading={q.isLoading} error={q.error} empty={(q.data?.length ?? 0) === 0}>
      {q.data?.map((p) => (
        <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
          <div className="min-w-0">
            <p className="truncate font-medium">{p.customer?.full_name ?? '—'}</p>
            <p className="text-xs text-gray-500">Abono #{p.payment_number} · {PAYMENT_METHOD_LABELS[p.method] ?? p.method} · {formatDateTime(p.created_at, tz)}</p>
          </div>
          <span className={`font-semibold tabular ${p.status === 'voided' ? 'text-gray-400 line-through' : 'text-emerald-700'}`}>{formatMoney(p.amount, sym)}</span>
        </li>
      ))}
    </ListCard>
  )
}

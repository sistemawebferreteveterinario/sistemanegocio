import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, BarChart3, Boxes, Package, ReceiptText, Truck, Undo2, Wallet, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ReturnWithdrawalDialog } from '@/features/cash/ReturnWithdrawalDialog'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { DataTable } from '@/components/ui/DataTable'
import { formatPct, ownerCut, ownerCutByDays, useOwnerCutPercent } from '@/features/dashboard/ownerCut'
import { useAuth, useStore } from '@/features/auth/useAuth'
import type { PermissionRequirement } from '@/features/auth/permissions'
import { todayIn } from '@/features/customers/shared'
import { toUserMessage } from '@/lib/errors'
import { formatDate, formatDateTime, formatMoney, formatQty } from '@/lib/format'
import { cn } from '@/lib/cn'
import { PAYMENT_METHOD_LABELS } from '@/features/dashboard/labels'
import { rangeDays, rangeFor } from './range'
import { DailyBars, Metric, periodLabel, RangeFilter, SectionTitle, ShareRow, type DateRange } from './components'
import { ExportButtons } from './export/ExportButtons'
import { useDocContext } from './export/useDocContext'
import { monthLabel } from './export/doc'
import { cashDoc, inventoryDoc, productsDoc, purchasesDoc, receivablesDoc, salesByMonth, salesDoc } from './export/builders'
import {
  fetchCashReport, fetchCashWithdrawals, fetchInventoryReport, fetchProductsReport, fetchPurchasesReport, fetchReceivablesReport, fetchSalesReport,
} from './reports.service'

type TabKey = 'ventas' | 'productos' | 'inventario' | 'cartera' | 'compras' | 'caja'
const TABS: Array<{ key: TabKey; label: string; icon: LucideIcon; need?: PermissionRequirement; dated: boolean; help: string }> = [
  { key: 'ventas', label: 'Ventas', icon: BarChart3, dated: true, help: 'Cuánto se vendió, de contado y al crédito, por día y por vendedor.' },
  { key: 'productos', label: 'Productos', icon: Package, dated: true, help: 'Qué productos y categorías se venden más.' },
  { key: 'inventario', label: 'Inventario', icon: Boxes, need: 'products.view', dated: false, help: 'Existencias actuales, productos bajo mínimo y valor del inventario.' },
  { key: 'cartera', label: 'Cuentas por cobrar', icon: ReceiptText, need: 'customers.view', dated: false, help: 'Quién debe y desde hace cuánto está vencido.' },
  { key: 'compras', label: 'Compras', icon: Truck, need: 'purchases.view', dated: true, help: 'Cuánto se compró y a qué proveedores.' },
  { key: 'caja', label: 'Cierres de caja', icon: Wallet, need: 'cash.manage', dated: true, help: 'Faltantes y sobrantes en los cierres de caja.' },
]

export function ReportsPage() {
  const store = useStore()
  const { can } = useAuth()
  const [params, setParams] = useSearchParams()
  const today = todayIn(store.timezone)
  const [range, setRange] = useState<DateRange>({ key: 'month', ...rangeFor('month', today) })
  const tabs = TABS.filter((t) => !t.need || can(t.need))
  const current = tabs.find((t) => t.key === params.get('r')) ?? tabs[0]!

  return (
    <>
      <PageHeader title="Reportes" description={current.help} />
      <label className="mb-4 block sm:hidden print:hidden">
        <span className="mb-1 block text-sm font-medium">Reporte</span>
        <select value={current.key} onChange={(e) => setParams({ r: e.target.value }, { replace: true })}
          className="h-11 w-full rounded-lg border border-line bg-white px-3 text-base font-medium">
          {tabs.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
        </select>
      </label>
      <nav aria-label="Tipo de reporte" className="mb-4 hidden gap-1 sm:flex overflow-x-auto rounded-xl border border-line bg-white p-1 print:hidden">
        {tabs.map((t) => (
          <button key={t.key} type="button" aria-current={t.key === current.key ? 'page' : undefined}
            onClick={() => setParams({ r: t.key }, { replace: true })}
            className={cn('inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium',
              t.key === current.key ? 'bg-ink text-white' : 'text-graphite hover:bg-mist')}>
            <t.icon className="size-4" aria-hidden="true" /> {t.label}
          </button>
        ))}
      </nav>
      {current.dated && <div className="mb-4"><RangeFilter value={range} today={today} onChange={setRange} /></div>}
      <p className="mb-4 hidden text-sm print:block">{store.store_name} · {current.label}{current.dated ? ` · ${periodLabel(range, store.timezone)}` : ''}</p>
      {current.key === 'ventas' && <SalesReportView range={range} />}
      {current.key === 'productos' && <ProductsReportView range={range} />}
      {current.key === 'inventario' && <InventoryReportView />}
      {current.key === 'cartera' && <ReceivablesReportView />}
      {current.key === 'compras' && <PurchasesReportView range={range} />}
      {current.key === 'caja' && <CashReportView range={range} />}
    </>
  )
}

function Loading({ q }: { q: { isLoading: boolean; error: unknown } }) {
  if (q.isLoading) return <Spinner className="m-6" />
  if (q.error) return <Alert tone="error">{toUserMessage(q.error)}</Alert>
  return null
}

const fileStamp = (r: DateRange) => (r.from === r.to ? r.from : `${r.from}_a_${r.to}`)

// ---------------------------------------------------------------------
// Ventas
// ---------------------------------------------------------------------
function SalesReportView({ range }: { range: DateRange }) {
  const store = useStore()
  const { can } = useAuth()
  const [returning, setReturning] = useState<{ id: number; amount: number; description: string | null } | null>(null)
  const sym = store.currency_symbol
  const ctx = useDocContext(periodLabel(range, store.timezone), fileStamp(range))
  const q = useQuery({ queryKey: ['report-sales', store.store_id, range.from, range.to], queryFn: () => fetchSalesReport(store.store_id, range.from, range.to) })
  const wq = useQuery({ queryKey: ['report-withdrawals', store.store_id, range.from, range.to], queryFn: () => fetchCashWithdrawals(store.store_id, range.from, range.to) })
  const { pct } = useOwnerCutPercent(store, q.data?.cost_visible === true)
  if (!q.data) return <Loading q={q} />
  const w = wq.data
  const d = q.data
  // Parte del dueño: se aparta día por día de la ganancia, antes de lo sacado y los salarios.
  const cut = pct > 0 ? ownerCutByDays(d.by_day, pct) : 0
  const pctLabel = formatPct(pct)
  const t = d.totals
  if (t.count === 0 && d.voided.count === 0 && d.collections.count === 0) {
    return <Card><EmptyState icon={BarChart3} title="Sin ventas en este periodo" description="Elija otro periodo para ver resultados." /></Card>
  }
  const methodMax = Math.max(d.by_method.cash, d.by_method.card, d.by_method.transfer, d.by_method.credit)
  // Periodos largos (más de 2 meses): gráfico y tabla por mes para que se lean bien.
  const monthly = rangeDays(range.from, range.to) > 62
  const months = monthly ? salesByMonth(d.by_day) : []
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><ExportButtons build={() => salesDoc(d, ctx)} /></div>
      {/* Igual que el panel: contado + abonos = cobrado; el crédito va aparte. */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="sales-metrics">
        <Metric label="Ventas de contado" value={formatMoney(t.paid, sym)} hint="Dinero recibido al vender" />
        <Metric label="Abonos recibidos" value={formatMoney(d.collections.total, sym)} hint={`${d.collections.count} ${d.collections.count === 1 ? 'abono' : 'abonos'} de clientes a créditos`} />
        <Metric tone="dark" label="Cobrado total" value={formatMoney(t.paid + d.collections.total, sym)} hint="Contado + abonos: todo lo que entró" />
        <Metric label="Vendido al crédito" value={formatMoney(t.credit, sym)} tone={t.credit > 0 ? 'warn' : undefined} hint={`${t.credit_count} ${t.credit_count === 1 ? 'venta' : 'ventas'} al crédito · aún no cobrado`} />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {d.cost_visible && <Metric label="Ganancia cobrada" value={formatMoney(t.profit, sym)} hint={(t.profit_pending ?? 0) > 0 ? `Falta cobrar ${formatMoney(t.profit_pending, sym)} de ganancia` : 'Contado + abonos recibidos'} />}
        {w && <Metric label="Sacado de caja" value={formatMoney(w.total, sym)} tone={w.total > 0 ? 'warn' : undefined}
          hint={`De la ganancia ${formatMoney(w.profit_total, sym)} · de lo vendido ${formatMoney(w.sales_total, sym)}`} />}
        {w && w.payroll_total > 0 && <Metric label="Salarios pagados" value={formatMoney(w.payroll_total, sym)} tone="warn" hint={`${w.payroll.length} ${w.payroll.length === 1 ? 'pago' : 'pagos'} a empleados`} />}
        {w && w.owner_total > 0 && <Metric label="Abonos del dueño" value={formatMoney(w.owner_total, sym)} tone="warn" hint={`${w.owner.length} ${w.owner.length === 1 ? 'abono' : 'abonos'} por lo que se llevó`} />}
        {cut > 0 && <Metric label={`Su parte (${pctLabel})`} value={formatMoney(cut, sym)} hint={`${pctLabel} de la ganancia de cada día del periodo, apartado primero`} />}
        {d.cost_visible && w && <Metric tone="dark" label="Ganancia final" value={formatMoney((t.profit ?? 0) - cut - w.profit_total - w.payroll_total - w.owner_total, sym)}
          hint={`Ganancia cobrada ${formatMoney(t.profit, sym)}${cut > 0 ? ` − su ${pctLabel} ${formatMoney(cut, sym)}` : ''} − sacado de la ganancia ${formatMoney(w.profit_total, sym)}${w.payroll_total > 0 ? ` − salarios ${formatMoney(w.payroll_total, sym)}` : ''}${w.owner_total > 0 ? ` − abonos del dueño ${formatMoney(w.owner_total, sym)}` : ''}`} />}
        <Metric label="Descuentos" value={formatMoney(t.discounts, sym)} />
      </div>
      {d.cost_visible && (
        <p className="rounded-lg bg-mist px-3 py-2 text-xs text-graphite" data-testid="profit-note">
          <span className="font-semibold">Cómo se calcula la ganancia:</span> lo vendido de contado cuenta el día de la venta; lo vendido al crédito
          cuenta conforme el cliente abona. En este periodo: ganancia de todo lo vendido {formatMoney(t.profit_sales, sym)}
          {t.total > 0 ? ` (margen ${(((t.profit_sales ?? 0) / t.total) * 100).toFixed(1)}%)` : ''}; {formatMoney(t.profit_from_payments, sym)} de la ganancia cobrada vino de abonos
          {(t.profit_pending ?? 0) > 0 ? <>; faltan {formatMoney(t.profit_pending, sym)} por cobrar.</> : '.'}
        </p>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card className="p-4">
          {monthly && months.length >= 2
            ? <DailyBars days={months.map((m) => ({ day: `${m.month}-01`, total: m.total, count: m.count }))} currency={sym} timeZone={store.timezone} title="Ventas por mes" labelOf={monthLabel} />
            : d.by_day.length >= 2
              ? <DailyBars days={d.by_day} currency={sym} timeZone={store.timezone} />
              : <p className="text-sm text-gray-500">El gráfico aparece al elegir un periodo de varios días.</p>}
        </Card>
        <Card className="space-y-3 p-4">
          <SectionTitle>¿Cómo pagaron?</SectionTitle>
          <ShareRow label="Efectivo" amount={d.by_method.cash} max={methodMax} currency={sym} />
          <ShareRow label="Tarjeta" amount={d.by_method.card} max={methodMax} currency={sym} />
          <ShareRow label="Transferencia" amount={d.by_method.transfer} max={methodMax} currency={sym} />
          <ShareRow label="Al crédito (por cobrar)" amount={d.by_method.credit} max={methodMax} currency={sym} />
          <div className="space-y-1 border-t border-line pt-3 text-sm">
            <p className="flex justify-between"><span className="text-gray-600">Abonos recibidos de clientes</span><span className="font-semibold tabular">{formatMoney(d.collections.total, sym)}</span></p>
            {d.voided.count > 0 && <p className="flex justify-between text-red-600"><span>Ventas anuladas ({d.voided.count})</span><span className="tabular">{formatMoney(d.voided.total, sym)}</span></p>}
            {d.edited.count > 0 && <p className="flex justify-between text-gray-600"><span>Ventas corregidas</span><span className="tabular">{d.edited.count}</span></p>}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 2xl:grid-cols-2">
        <Card>
          <div className="p-4 pb-0"><SectionTitle aside={monthly ? <span className="text-xs text-gray-500">El detalle por día está en el Excel y el PDF</span> : undefined}>{monthly ? 'Por mes' : 'Por día'}</SectionTitle></div>
          {monthly ? (
            <DataTable rows={[...months].reverse()} rowKey={(r) => r.month} columns={[
              { header: 'Mes', cell: (r) => <span className="whitespace-nowrap capitalize">{monthLabel(r.month)}</span>, mobile: 'title' },
              { header: 'Ventas', cell: (r) => r.count, align: 'right' },
              { header: 'Contado', cell: (r) => formatMoney(r.paid, sym), align: 'right' },
              { header: 'Crédito', cell: (r) => formatMoney(r.credit, sym), align: 'right' },
              { header: 'Total vendido', cell: (r) => formatMoney(r.total, sym), align: 'right' },
              { header: 'Abonos', cell: (r) => formatMoney(r.collections, sym), align: 'right' },
              { header: 'Cobrado', cell: (r) => <span className="font-semibold">{formatMoney(r.paid + r.collections, sym)}</span>, align: 'right', mobile: 'value' },
            ]} />
          ) : (
          <DataTable rows={[...d.by_day].reverse()} rowKey={(r) => r.day} columns={[
            { header: 'Fecha', cell: (r) => <span className="whitespace-nowrap">{formatDate(r.day, store.timezone)}</span>, mobile: 'title' },
            { header: 'Ventas', cell: (r) => r.count, align: 'right' },
            { header: 'Contado', cell: (r) => formatMoney(r.paid, sym), align: 'right' },
            { header: 'Crédito', cell: (r) => formatMoney(r.credit, sym), align: 'right' },
            { header: 'Total vendido', cell: (r) => formatMoney(r.total, sym), align: 'right' },
            { header: 'Abonos', cell: (r) => formatMoney(r.collections, sym), align: 'right' },
            { header: 'Cobrado', cell: (r) => <span className="font-semibold">{formatMoney(r.paid + r.collections, sym)}</span>, align: 'right', mobile: 'value' },
            ...(d.cost_visible ? [{ header: 'Ganancia', cell: (r: (typeof d.by_day)[number]) => formatMoney(r.profit ?? 0, sym), align: 'right' as const }] : []),
            ...(pct > 0 ? [{ header: `Su ${pctLabel}`, cell: (r: (typeof d.by_day)[number]) => formatMoney(ownerCut(r.profit, pct), sym), align: 'right' as const }] : []),
          ]} />
          )}
        </Card>
        <Card>
          <div className="p-4 pb-0"><SectionTitle>Por vendedor</SectionTitle></div>
          <DataTable rows={d.by_seller} rowKey={(r) => r.user_id} columns={[
            { header: 'Vendedor', cell: (r) => r.name ?? 'Usuario', mobile: 'title' },
            { header: 'Ventas', cell: (r) => r.count, align: 'right' },
            { header: 'Al crédito', cell: (r) => formatMoney(r.credit, sym), align: 'right' },
            { header: 'Total', cell: (r) => formatMoney(r.total, sym), align: 'right', mobile: 'value' },
          ]} />
        </Card>
      </div>

      {w && (
        <Card data-testid="withdrawals-list">
          <div className="p-4 pb-0">
            <SectionTitle aside={<span className="text-xs text-gray-500">«Sacar dinero» en Caja · solo lo «de la ganancia» se resta de la ganancia · no incluye compras ni depósitos al banco</span>}>Dinero sacado de caja</SectionTitle>
          </div>
          {w.list.length === 0
            ? <p className="p-4 text-sm text-gray-500">No se sacó dinero de caja en este periodo.</p>
            : <DataTable rows={w.list} rowKey={(r) => String(r.id)} columns={[
                { header: 'Fecha', cell: (r) => <span className="whitespace-nowrap">{formatDateTime(r.at, store.timezone)}</span> },
                { header: 'Motivo', cell: (r) => r.description ?? '—', mobile: 'title' },
                { header: 'Se descontó de', cell: (r) => r.from_profit ? 'La ganancia' : 'Lo vendido' },
                { header: 'Lo sacó', cell: (r) => r.cashier ?? '—' },
                { header: 'Monto', cell: (r) => <span className="font-semibold">{formatMoney(r.amount, sym)}</span>, align: 'right', mobile: 'value' },
                ...(can('cash.manage') ? [{ header: '', align: 'right' as const, cell: (r: (typeof w.list)[number]) => (
                  <Button size="sm" variant="ghost" title="Devolver este dinero a la caja" aria-label={`Devolver a la caja ${r.description ?? ''}`} data-testid="return-withdrawal"
                    icon={<Undo2 className="size-4 text-emerald-700" />} onClick={() => setReturning(r)}>Devolver</Button>) }] : []),
              ]}
              footer={can('cash.manage') ? ['Total', '', '', '', formatMoney(w.total, sym), ''] : ['Total', '', '', '', formatMoney(w.total, sym)]} />}
        </Card>
      )}

      {w && w.payroll.length > 0 && (
        <Card data-testid="payroll-list">
          <div className="p-4 pb-0">
            <SectionTitle aside={<span className="text-xs text-gray-500">El salario completo se resta de la ganancia · se entregó lo que quedó después de descontar</span>}>Salarios pagados</SectionTitle>
          </div>
          <DataTable rows={w.payroll} rowKey={(r) => r.id} columns={[
            { header: 'Fecha', cell: (r) => <span className="whitespace-nowrap">{formatDateTime(r.at, store.timezone)}</span> },
            { header: 'Empleado', cell: (r) => r.employee, mobile: 'title' },
            { header: 'Días', cell: (r) => r.days, align: 'right' },
            { header: 'Salario', cell: (r) => formatMoney(r.gross, sym), align: 'right' },
            { header: 'Productos', cell: (r) => formatMoney(r.products, sym), align: 'right' },
            { header: 'Dinero', cell: (r) => formatMoney(r.cash, sym), align: 'right' },
            { header: 'Entregado', cell: (r) => <span className="font-semibold">{formatMoney(r.net, sym)}</span>, align: 'right', mobile: 'value' },
          ]}
          footer={['Total', '', '', formatMoney(w.payroll_total, sym), '', '', '']} />
        </Card>
      )}

      <Card data-testid="payments-list">
        <div className="p-4 pb-0">
          <SectionTitle aside={<span className="text-xs text-gray-500">Pagos de clientes a sus créditos · no son ventas nuevas</span>}>Abonos recibidos</SectionTitle>
        </div>
        {d.collections_list.length === 0
          ? <p className="p-4 text-sm text-gray-500">No hubo abonos en este periodo.</p>
          : <DataTable rows={d.collections_list} rowKey={(r) => r.id} columns={[
              { header: 'Fecha', cell: (r) => <span className="whitespace-nowrap">{formatDateTime(r.at, store.timezone)}</span> },
              { header: 'Recibo', cell: (r) => <span className="whitespace-nowrap">{receiptLabel(r)}</span> },
              { header: 'Cliente', cell: (r) => r.customer ?? '—', mobile: 'title' },
              { header: 'Forma de pago', cell: (r) => PAYMENT_METHOD_LABELS[r.method] ?? r.method },
              { header: 'Atendió', cell: (r) => r.cashier ?? '—' },
              { header: 'Monto', cell: (r) => <span className="font-semibold">{formatMoney(r.amount, sym)}</span>, align: 'right', mobile: 'value' },
            ]}
            footer={['Total', '', '', '', '', formatMoney(d.collections.total, sym)]} />}
      </Card>
      {returning && <ReturnWithdrawalDialog storeId={store.store_id} currency={sym} movement={returning} onClose={() => setReturning(null)} />}
    </div>
  )
}

const receiptLabel = (r: { number: number; code: string | null }) => r.code ?? `R-${String(r.number).padStart(6, '0')}`

// ---------------------------------------------------------------------
// Productos
// ---------------------------------------------------------------------
function ProductsReportView({ range }: { range: DateRange }) {
  const store = useStore()
  const navigate = useNavigate()
  const sym = store.currency_symbol
  const ctx = useDocContext(periodLabel(range, store.timezone), fileStamp(range))
  const q = useQuery({ queryKey: ['report-products', store.store_id, range.from, range.to], queryFn: () => fetchProductsReport(store.store_id, range.from, range.to) })
  if (!q.data) return <Loading q={q} />
  const d = q.data
  if (d.products.length === 0) return <Card><EmptyState icon={Package} title="Sin ventas en este periodo" description="Elija otro periodo para ver los productos vendidos." /></Card>
  const catMax = Math.max(...d.categories.map((c) => c.revenue), 1)
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><ExportButtons build={async () => productsDoc(await fetchProductsReport(store.store_id, range.from, range.to, 5000), ctx)} /></div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card>
          <div className="p-4 pb-0"><SectionTitle aside={<span className="text-xs text-gray-500">{d.product_count} productos vendidos</span>}>Más vendidos</SectionTitle></div>
          <DataTable rows={d.products} rowKey={(r) => r.product_id} onRowClick={(r) => navigate(`/productos/${r.product_id}`)} columns={[
            { header: 'Producto', cell: (r) => <><span className="font-medium">{r.name}</span><span className="block text-xs text-gray-500">{r.sku}{r.category ? ` · ${r.category}` : ''}</span></>, mobile: 'title' },
            { header: 'Cantidad', cell: (r) => `${formatQty(r.quantity)} ${r.unit}`, align: 'right' },
            { header: 'Vendido', cell: (r) => formatMoney(r.revenue, sym), align: 'right', mobile: 'value' },
            ...(d.cost_visible ? [{ header: 'Ganancia de lo vendido', cell: (r: (typeof d.products)[number]) => formatMoney(r.profit, sym), align: 'right' as const }] : []),
          ]} />
        </Card>
        <Card className="h-fit space-y-3 p-4">
          <SectionTitle>Por categoría</SectionTitle>
          {d.categories.map((c) => <ShareRow key={c.category} label={c.category} amount={c.revenue} max={catMax} currency={sym} />)}
        </Card>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------
// Inventario
// ---------------------------------------------------------------------
function InventoryReportView() {
  const store = useStore()
  const navigate = useNavigate()
  const sym = store.currency_symbol
  const [onlyLow, setOnlyLow] = useState(false)
  const ctx = useDocContext(null, todayIn(store.timezone))
  const q = useQuery({ queryKey: ['report-inventory', store.store_id], queryFn: () => fetchInventoryReport(store.store_id) })
  if (!q.data) return <Loading q={q} />
  const d = q.data
  const rows = onlyLow ? d.rows.filter((r) => r.low) : d.rows
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Productos con inventario" value={d.totals.products} />
        <Metric label="Bajo el mínimo" value={d.totals.low} tone={d.totals.low > 0 ? 'warn' : undefined} hint="Conviene reponerlos" />
        <Metric label="Agotados" value={d.totals.out} tone={d.totals.out > 0 ? 'bad' : undefined} />
        {d.cost_visible && <Metric tone="dark" label="Valor del inventario" value={formatMoney(d.totals.value, sym)} hint="A costo promedio" />}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm print:hidden">
          <input type="checkbox" className="size-4 accent-ink" checked={onlyLow} onChange={(e) => setOnlyLow(e.target.checked)} />
          Mostrar sólo los que hay que reponer
        </label>
        <ExportButtons build={() => inventoryDoc(d, ctx)} />
      </div>
      <Card>
        {rows.length === 0 ? <EmptyState icon={Boxes} title={onlyLow ? 'Nada por reponer' : 'Sin productos con inventario'} /> : (
          <DataTable rows={rows} rowKey={(r) => r.product_id} onRowClick={(r) => navigate(`/productos/${r.product_id}`)}
            columns={[
              { header: 'Producto', cell: (r) => <><span className="font-medium">{r.name}</span><span className="block text-xs text-gray-500">{r.sku}{r.category ? ` · ${r.category}` : ''}</span></>, mobile: 'title' },
              { header: 'Existencia', cell: (r) => <span className={cn(r.stock <= 0 ? 'font-semibold text-red-600' : r.low && 'font-semibold text-amber-700')}>{formatQty(r.stock)} {r.unit}</span>, align: 'right', mobile: 'value' },
              { header: 'Mínimo', cell: (r) => `${formatQty(r.min_stock)} ${r.unit}`, align: 'right' },
              { header: 'Estado', cell: (r) => (r.stock <= 0 ? <Badge tone="danger">Agotado</Badge> : r.low ? <Badge tone="warning">Reponer</Badge> : <Badge tone="success">Bien</Badge>) },
              ...(d.cost_visible ? [
                { header: 'Costo prom.', cell: (r: (typeof rows)[number]) => formatMoney(r.avg_cost, sym), align: 'right' as const },
                { header: 'Valor', cell: (r: (typeof rows)[number]) => formatMoney(r.value, sym), align: 'right' as const },
              ] : []),
            ]} />
        )}
      </Card>
    </div>
  )
}

// ---------------------------------------------------------------------
// Cuentas por cobrar
// ---------------------------------------------------------------------
function ReceivablesReportView() {
  const store = useStore()
  const navigate = useNavigate()
  const sym = store.currency_symbol
  const ctx = useDocContext(null, todayIn(store.timezone))
  const q = useQuery({ queryKey: ['report-receivables', store.store_id], queryFn: () => fetchReceivablesReport(store.store_id) })
  if (!q.data) return <Loading q={q} />
  const d = q.data
  const t = d.totals
  const overdue = t.d30 + t.d60 + t.d90 + t.d90p
  if (d.rows.length === 0) return <Card><EmptyState icon={ReceiptText} title="Nadie debe" description="No hay saldos pendientes de clientes." /></Card>
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric tone="dark" label="Total por cobrar" value={formatMoney(t.total, sym)} hint={`${t.customers} clientes`} />
        <Metric label="Al día" value={formatMoney(t.current, sym)} hint="Aún no vence" />
        <Metric label="Vencido" value={formatMoney(overdue, sym)} tone={overdue > 0 ? 'warn' : undefined} hint={`Al ${formatDate(d.as_of, store.timezone)}`} />
        <Metric label="Más de 90 días" value={formatMoney(t.d90p, sym)} tone={t.d90p > 0 ? 'bad' : undefined} hint="Difícil de cobrar" />
      </div>
      <div className="flex justify-end"><ExportButtons build={() => receivablesDoc(d, ctx)} /></div>
      <Card>
        <DataTable rows={d.rows} rowKey={(r) => r.customer_id} onRowClick={(r) => navigate(`/clientes/${r.customer_id}`)}
          columns={[
            { header: 'Cliente', cell: (r) => <><span className="font-medium">{r.name}</span>{r.phone && <span className="block text-xs text-gray-500">{r.phone}</span>}</>, mobile: 'title' },
            { header: 'Al día', cell: (r) => money0(r.current, sym), align: 'right' },
            { header: '1-30 días', cell: (r) => money0(r.d30, sym), align: 'right' },
            { header: '31-60', cell: (r) => money0(r.d60, sym), align: 'right' },
            { header: '61-90', cell: (r) => money0(r.d90, sym), align: 'right' },
            { header: '+90', cell: (r) => money0(r.d90p, sym), align: 'right' },
            { header: 'Atraso', cell: (r) => (r.max_late > 0 ? <span className={cn('font-medium', r.max_late > 60 ? 'text-red-600' : 'text-amber-700')}>{r.max_late} días</span> : 'Al día'), align: 'right' },
            { header: 'Total', cell: (r) => formatMoney(r.total, sym), align: 'right', mobile: 'value' },
          ]}
          footer={['Total', money0(t.current, sym), money0(t.d30, sym), money0(t.d60, sym), money0(t.d90, sym), money0(t.d90p, sym), '', formatMoney(t.total, sym)]} />
      </Card>
    </div>
  )
}
const money0 = (v: number, sym: string) => (v ? formatMoney(v, sym) : '—')

// ---------------------------------------------------------------------
// Compras
// ---------------------------------------------------------------------
function PurchasesReportView({ range }: { range: DateRange }) {
  const store = useStore()
  const sym = store.currency_symbol
  const ctx = useDocContext(periodLabel(range, store.timezone), fileStamp(range))
  const q = useQuery({ queryKey: ['report-purchases', store.store_id, range.from, range.to], queryFn: () => fetchPurchasesReport(store.store_id, range.from, range.to) })
  if (!q.data) return <Loading q={q} />
  const d = q.data
  if (d.totals.count === 0) return <Card><EmptyState icon={Truck} title="Sin compras en este periodo" /></Card>
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Metric tone="dark" label="Total comprado" value={formatMoney(d.totals.total, sym)} hint={`${d.totals.count} compras`} />
        <Metric label="Pagado con efectivo de caja" value={formatMoney(d.totals.from_cash, sym)} />
        <Metric label="Proveedores" value={d.by_supplier.length} />
      </div>
      <div className="flex justify-end"><ExportButtons build={() => purchasesDoc(d, ctx)} /></div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <Card>
          <div className="p-4 pb-0"><SectionTitle>Por proveedor</SectionTitle></div>
          <DataTable rows={d.by_supplier} rowKey={(r) => r.supplier_id ?? 'none'} columns={[
            { header: 'Proveedor', cell: (r) => r.name, mobile: 'title' },
            { header: 'Compras', cell: (r) => r.count, align: 'right' },
            { header: 'Última', cell: (r) => formatDate(r.last_date, store.timezone), align: 'right' },
            { header: 'Total', cell: (r) => formatMoney(r.total, sym), align: 'right', mobile: 'value' },
          ]} />
        </Card>
        <Card>
          <div className="p-4 pb-0"><SectionTitle>Productos comprados</SectionTitle></div>
          <DataTable rows={d.by_product} rowKey={(r) => r.product_id} columns={[
            { header: 'Producto', cell: (r) => r.name, mobile: 'title' },
            { header: 'Cantidad', cell: (r) => `${formatQty(r.quantity)} ${r.unit}`, align: 'right' },
            { header: 'Total', cell: (r) => formatMoney(r.total, sym), align: 'right', mobile: 'value' },
          ]} />
        </Card>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------
// Cierres de caja
// ---------------------------------------------------------------------
function CashReportView({ range }: { range: DateRange }) {
  const store = useStore()
  const navigate = useNavigate()
  const sym = store.currency_symbol
  const ctx = useDocContext(periodLabel(range, store.timezone), fileStamp(range))
  const q = useQuery({ queryKey: ['report-cash', store.store_id, range.from, range.to], queryFn: () => fetchCashReport(store.store_id, range.from, range.to) })
  if (!q.data) return <Loading q={q} />
  const d = q.data
  if (d.totals.sessions === 0) return <Card><EmptyState icon={Wallet} title="Sin cierres de caja en este periodo" /></Card>
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Metric label="Cierres" value={d.totals.sessions} hint={`${d.totals.with_difference} con diferencia`} />
        <Metric label="Efectivo contado" value={formatMoney(d.totals.counted, sym)} />
        <Metric label="Faltantes" value={formatMoney(d.totals.shortage, sym)} tone={d.totals.shortage < 0 ? 'bad' : undefined} />
        <Metric label="Sobrantes" value={formatMoney(d.totals.overage, sym)} tone={d.totals.overage > 0 ? 'warn' : undefined} />
      </div>
      <div className="flex justify-end"><ExportButtons build={() => cashDoc(d, ctx)} /></div>
      <Card>
        <DataTable rows={d.rows} rowKey={(r) => r.session_id} onRowClick={(r) => navigate(`/caja/${r.session_id}`)}
          rowClassName={(r) => (r.difference < 0 ? 'bg-red-50/60' : undefined)}
          columns={[
            { header: 'Cierre', cell: (r) => formatDateTime(r.closed_at, store.timezone), mobile: 'title' },
            { header: 'Caja', cell: (r) => r.register },
            { header: 'Cajero', cell: (r) => r.cashier ?? '—' },
            { header: 'Esperado', cell: (r) => formatMoney(r.expected, sym), align: 'right' },
            { header: 'Contado', cell: (r) => formatMoney(r.counted, sym), align: 'right' },
            { header: 'Diferencia', cell: (r) => <DiffCell value={r.difference} sym={sym} />, align: 'right', mobile: 'value' },
          ]} />
      </Card>
    </div>
  )
}

function DiffCell({ value, sym }: { value: number; sym: string }) {
  if (value === 0) return <span className="text-gray-500">Cuadrada</span>
  return (
    <span className={cn('inline-flex items-center gap-1 font-semibold', value < 0 ? 'text-red-600' : 'text-amber-700')}>
      {value < 0 && <AlertTriangle className="size-3.5" aria-hidden="true" />}
      {value < 0 ? 'Faltan' : 'Sobran'} {formatMoney(Math.abs(value), sym)}
    </span>
  )
}

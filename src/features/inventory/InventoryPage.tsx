import { useDeferredValue, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { AlertTriangle, Boxes, Coins, PackageCheck, Tags, TrendingUp, ChevronLeft, ChevronRight, ClipboardList, Search, SlidersHorizontal, X } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { SelectField, TextField } from '@/components/ui/Field'
import { Table, TableWrap, Td, Th, Tr } from '@/components/ui/Table'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { cn } from '@/lib/cn'
import { formatMoney, formatQty } from '@/lib/format'
import { MOVEMENT_LABELS } from '@/features/dashboard/labels'
import { fetchAllProducts, fetchKardex, fetchProduct, fetchProducts } from '@/features/catalog/catalog.service'
import { ExportButtons } from '@/features/reports/export/ExportButtons'
import { useDocContext } from '@/features/reports/export/useDocContext'
import { stockDoc } from '@/features/reports/export/catalogDocs'
import { todayIn } from '@/features/customers/shared'
import { catalogKeys } from '@/features/catalog/hooks'
import { AdjustStockDialog, type AdjustTarget } from './AdjustStockDialog'
import { KardexTable } from './KardexTable'
import { StatCard } from '@/components/ui/StatCard'
import { fetchInventorySummary } from '@/features/reports/reports.service'
import { useListState } from '@/lib/useListState'

const PAGE_SIZE = 25

export function InventoryPage() {
  const { can } = useAuth()
  const [params, setParams] = useSearchParams()
  const canStock = can('products.view')
  const canKardex = can('inventory.view')
  const view = params.get('vista') === 'kardex' && canKardex ? 'kardex' : canStock ? 'stock' : 'kardex'

  const setView = (v: 'stock' | 'kardex') => setParams(v === 'kardex' ? { vista: 'kardex' } : {}, { replace: true })

  return (
    <>
      <PageHeader title="Inventario" description="Existencias en unidad base, ajustes con motivo y kardex de cada movimiento." />
      {canStock && canKardex && (
        <div role="tablist" className="mb-4 inline-flex rounded-lg border border-line bg-white p-1">
          {([['stock', 'Existencias', Boxes], ['kardex', 'Kardex', ClipboardList]] as const).map(([key, label, Icon]) => (
            <button key={key} role="tab" aria-selected={view === key} onClick={() => setView(key)}
              className={cn('inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium', view === key ? 'bg-ink text-white' : 'text-graphite hover:bg-mist')}>
              <Icon className="size-4" /> {label}
            </button>
          ))}
        </div>
      )}
      {view === 'stock' ? <StockView /> : <KardexView productId={params.get('producto')} onClearProduct={() => setParams({ vista: 'kardex' }, { replace: true })} />}
    </>
  )
}

function StockView() {
  const store = useStore()
  const { can } = useAuth()
  const [search, setSearch] = useListState('inventario.buscar', '')
  const [lowOnly, setLowOnly] = useListState('inventario.bajos', false)
  const [page, setPage] = useListState('inventario.pagina', 0)
  const [adjusting, setAdjusting] = useState<AdjustTarget | null>(null)
  const q = useDeferredValue(search)
  const showCost = can('products.view_cost')
  const filters = { search: q, categoryId: '', status: 'active' as const, lowOnly, trackOnly: true, page, pageSize: PAGE_SIZE }
  const stock = useQuery({
    queryKey: [...catalogKeys.products(store.store_id), 'stock', filters],
    queryFn: () => fetchProducts(store.store_id, filters, null),
    placeholderData: keepPreviousData,
  })
  const rows = stock.data?.rows ?? []
  const total = stock.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const ctx = useDocContext(null, todayIn(store.timezone))
  const exportDoc = async () => {
    const all = await fetchAllProducts(store.store_id, { search: q, categoryId: '', status: 'active', lowOnly, trackOnly: true }, null)
    const f = [q.trim() && `búsqueda «${q.trim()}»`, lowOnly && 'solo bajo mínimo'].filter(Boolean).join(', ')
    return stockDoc(all, ctx, { costVisible: showCost, filters: f || undefined })
  }

  return (
    <>
      <InventoryTotals />
      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          <div className="relative">
            <TextField label="Buscar producto" type="search" value={search} placeholder="Nombre, código o código de barras" className="pl-9"
              onChange={(e) => { setSearch(e.target.value); setPage(0) }} />
            <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-gray-400" aria-hidden="true" />
          </div>
          <label className="flex h-10 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-ink" checked={lowOnly} onChange={(e) => { setLowOnly(e.target.checked); setPage(0) }} />
            Solo bajo mínimo
          </label>
        </div>
        <div className="mt-3 flex justify-end" data-testid="inventory-export"><ExportButtons build={exportDoc} /></div>
      </Card>
      <Card>
        {stock.isLoading ? <div className="p-6"><Spinner /></div> : stock.error ? (
          <div className="p-4"><Alert tone="error">{toUserMessage(stock.error)}</Alert></div>
        ) : rows.length === 0 ? (
          <EmptyState icon={Boxes} title={lowOnly ? 'Ningún producto bajo el mínimo' : 'Sin productos con control de inventario'} />
        ) : (
          <>
            <TableWrap>
              <Table>
                <thead>
                  <tr>
                    <Th>Producto</Th><Th className="text-right">Existencia</Th><Th className="hidden text-right sm:table-cell">Mínimo</Th>
                    {showCost && <Th className="hidden text-right md:table-cell">Valor</Th>}
                    <Th className="text-right">{can('inventory.adjust') ? 'Acciones' : ''}</Th>
                  </tr>
                </thead>
                <tbody className={stock.isFetching ? 'opacity-60' : undefined}>
                  {rows.map((p) => (
                    <Tr key={p.id}>
                      <Td>
                        <Link to={`/productos/${p.id}`} className="font-medium hover:underline">{p.name}</Link>
                        <p className="text-xs text-gray-500">{p.sku}</p>
                      </Td>
                      <Td className="text-right tabular">
                        <span className={p.is_low ? 'font-semibold text-amber-700' : 'font-medium'}>
                          {p.is_low && <AlertTriangle className="mr-1 inline size-3.5" aria-label="Bajo mínimo" />}
                          {formatQty(p.quantity)} {p.base_unit_symbol}
                        </span>
                      </Td>
                      <Td className="hidden text-right tabular text-gray-600 sm:table-cell">{formatQty(p.min_stock)} {p.base_unit_symbol}</Td>
                      {showCost && <Td className="hidden text-right tabular text-gray-600 md:table-cell">{formatMoney(Math.max(Number(p.quantity), 0) * Number(p.avg_cost ?? 0), store.currency_symbol)}</Td>}
                      <Td className="text-right">
                        {can('inventory.adjust') && (
                          <Button size="sm" variant="secondary" icon={<SlidersHorizontal className="size-3.5" />}
                            onClick={() => setAdjusting({ id: p.id as string, name: p.name ?? '', quantity: Number(p.quantity), base_unit_symbol: p.base_unit_symbol ?? '' })}>
                            Ajustar
                          </Button>
                        )}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableWrap>
            <Pager page={page} pages={pages} total={total} label="producto" onPage={setPage} />
          </>
        )}
      </Card>
      {adjusting && <AdjustStockDialog storeId={store.store_id} product={adjusting} onClose={() => setAdjusting(null)} />}
    </>
  )
}

function KardexView({ productId, onClearProduct }: { productId: string | null; onClearProduct: () => void }) {
  const store = useStore()
  const [type, setType] = useListState('kardex.tipo', '')
  const [from, setFrom] = useListState('kardex.desde', '')
  const [to, setTo] = useListState('kardex.hasta', '')
  const [page, setPage] = useListState('kardex.pagina', 0)
  const filters = { productId, type, from, to, page, pageSize: PAGE_SIZE }
  const kardex = useQuery({
    queryKey: [...catalogKeys.kardex(store.store_id), filters],
    queryFn: () => fetchKardex(store.store_id, filters, store.timezone),
    placeholderData: keepPreviousData,
  })
  const product = useQuery({
    queryKey: catalogKeys.product(store.store_id, productId ?? ''),
    queryFn: () => fetchProduct(store.store_id, productId as string),
    enabled: !!productId,
  })
  const total = kardex.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <>
      <Card className="mb-4 p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <SelectField label="Tipo de movimiento" value={type} onChange={(e) => { setType(e.target.value); setPage(0) }}>
            <option value="">Todos</option>
            {Object.entries(MOVEMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </SelectField>
          <TextField label="Desde" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(0) }} />
          <TextField label="Hasta" type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setPage(0) }} />
        </div>
        {productId && (
          <div className="mt-3">
            <Badge tone="brand">
              Producto: {product.data?.name ?? '…'}
              <button type="button" aria-label="Quitar filtro de producto" onClick={onClearProduct} className="ml-1 rounded hover:bg-black/10"><X className="size-3" /></button>
            </Badge>
          </div>
        )}
      </Card>
      <Card>
        {kardex.isLoading ? <div className="p-6"><Spinner /></div> : kardex.error ? (
          <div className="p-4"><Alert tone="error">{toUserMessage(kardex.error)}</Alert></div>
        ) : total === 0 ? (
          <EmptyState icon={ClipboardList} title="Sin movimientos" description="No hay movimientos con estos filtros." />
        ) : (
          <>
            <div className={kardex.isFetching ? 'opacity-60' : undefined}>
              <KardexTable rows={kardex.data?.rows ?? []} costVisible={kardex.data?.cost_visible ?? false} showProduct={!productId} timeZone={store.timezone} currency={store.currency_symbol} />
            </div>
            <Pager page={page} pages={pages} total={total} label="movimiento" onPage={setPage} />
          </>
        )}
      </Card>
    </>
  )
}

function Pager({ page, pages, total, label, onPage }: { page: number; pages: number; total: number; label: string; onPage: (p: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm text-gray-600">
      <span>{total} {label}{total === 1 ? '' : 's'}</span>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="secondary" aria-label="Página anterior" disabled={page === 0} onClick={() => onPage(page - 1)} icon={<ChevronLeft className="size-4" />} />
        <span className="tabular">{page + 1} / {pages}</span>
        <Button size="sm" variant="secondary" aria-label="Página siguiente" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)} icon={<ChevronRight className="size-4" />} />
      </div>
    </div>
  )
}

/** Totales de todo el inventario: unidades, valor a precio de venta y costo (si tiene permiso). */
function InventoryTotals() {
  const store = useStore()
  const sym = store.currency_symbol
  const q = useQuery({ queryKey: [...catalogKeys.products(store.store_id), 'summary'], queryFn: () => fetchInventorySummary(store.store_id) })
  if (q.error) return null // sin internet u otro error: la lista sigue funcionando
  const d = q.data
  const loading = q.isLoading
  const cost = d?.cost_visible ? d.cost_value : null
  return (
    <div className={cn('mb-4 grid gap-3 sm:grid-cols-2', d?.cost_visible !== false && 'xl:grid-cols-4')} data-testid="inventory-totals">
      <StatCard label="Productos disponibles" icon={PackageCheck} loading={loading}
        value={d ? formatQty(d.units) : '—'}
        hint={d ? `Suma de existencias en unidad base (lb, unidades…) · ${d.in_stock} de ${d.products} productos con existencia` : undefined} />
      <StatCard label="Total de referencia (precio de venta)" icon={Tags} loading={loading}
        value={d ? formatMoney(d.sale_value, sym) : '—'} hint="Lo que vale el inventario vendido al precio de la unidad base" />
      {d?.cost_visible !== false && (
        <>
          <StatCard label="Costo total del inventario" icon={Coins} loading={loading}
            value={cost !== null && cost !== undefined ? formatMoney(cost, sym) : '—'} hint="Existencias × costo promedio de compra" />
          <StatCard label="Ganancia estimada" icon={TrendingUp} loading={loading}
            value={d && cost !== null && cost !== undefined ? formatMoney(d.sale_value - cost, sym) : '—'} hint="Total de referencia menos el costo" />
        </>
      )}
    </div>
  )
}

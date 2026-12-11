import { useDeferredValue, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Package, Pencil, Plus, Search } from 'lucide-react'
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
import { useListState } from '@/lib/useListState'
import { toUserMessage } from '@/lib/errors'
import { formatMoney, formatQty } from '@/lib/format'
import { changeProductBaseUnit, fetchAllProducts, fetchProducts, flattenCategories, type ProductFilters, type ProductListRow, type UnitRow } from './catalog.service'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/ui/toastContext'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { ProfitCells, QuickEditRow } from './QuickEditRow'
import { ExportButtons } from '@/features/reports/export/ExportButtons'
import { useDocContext } from '@/features/reports/export/useDocContext'
import { catalogDoc } from '@/features/reports/export/catalogDocs'
import { todayIn } from '@/features/customers/shared'
import { catalogKeys, useCategories, useProductThumbs, useUnits } from './hooks'
import { ProductThumb } from './ProductThumb'
import { CatalogTabs } from './CatalogTabs'

const PAGE_SIZE = 25

export function ProductsPage() {
  const store = useStore()
  const { can } = useAuth()
  const navigate = useNavigate()
  const categories = useCategories(store.store_id)
  const [search, setSearch] = useListState('productos.buscar', '')
  const [categoryId, setCategoryId] = useListState('productos.categoria', '')
  const [status, setStatus] = useListState<ProductFilters['status']>('productos.estado', 'active')
  const [lowOnly, setLowOnly] = useListState('productos.bajos', false)
  const [page, setPage] = useListState('productos.pagina', 0)
  const deferredSearch = useDeferredValue(search)
  const showCost = can('products.view_cost')
  const canManage = can('products.manage')
  const [editMode, setEditMode] = useListState('productos.editar', false)
  const quick = editMode && canManage
  const units = useUnits(store.store_id)
  const qc = useQueryClient()
  const toast = useToast()
  const [unitChange, setUnitChange] = useState<{ row: ProductListRow; unit: UnitRow } | null>(null)
  const changeUnit = useSafeMutation({
    mutationFn: (c: { row: ProductListRow; unit: UnitRow }) => changeProductBaseUnit(store.store_id, c.row.id as string, c.unit.id, c.unit.allows_fraction),
    onSuccess: (_d, c) => {
      toast.success(`«${c.row.name}» ahora se vende por ${c.unit.name.toLowerCase()}.`)
      setUnitChange(null)
      void qc.invalidateQueries({ queryKey: catalogKeys.products(store.store_id) })
      void qc.invalidateQueries({ queryKey: catalogKeys.product(store.store_id, c.row.id as string) })
      void qc.invalidateQueries({ queryKey: catalogKeys.presentations(c.row.id as string) })
      void qc.invalidateQueries({ queryKey: ['pos-products', store.store_id] })
    },
    onError: (e) => { toast.error(toUserMessage(e)); setUnitChange(null) },
  })

  const categoryIds = useMemo(() => {
    if (!categoryId) return null
    return [categoryId, ...(categories.data ?? []).filter((c) => c.parent_id === categoryId).map((c) => c.id)]
  }, [categoryId, categories.data])

  const filters: ProductFilters = { search: deferredSearch, categoryId, status, lowOnly, page, pageSize: PAGE_SIZE }
  const products = useQuery({
    queryKey: [...catalogKeys.products(store.store_id), filters],
    queryFn: () => fetchProducts(store.store_id, filters, categoryIds),
    placeholderData: keepPreviousData,
  })
  const thumbs = useProductThumbs(products.data?.rows.map((r) => r.image_path) ?? [])
  const total = products.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const ctx = useDocContext(null, todayIn(store.timezone))
  const exportDoc = async () => {
    const all = await fetchAllProducts(store.store_id, { search: deferredSearch, categoryId, status, lowOnly }, categoryIds)
    const cat = categoryId ? flattenCategories(categories.data ?? []).find((c) => c.id === categoryId)?.label : null
    const f = [deferredSearch.trim() && `búsqueda «${deferredSearch.trim()}»`, cat && `categoría ${cat}`,
      status === 'inactive' ? 'solo inactivos' : status === 'all' ? 'activos e inactivos' : null, lowOnly && 'solo bajo mínimo'].filter(Boolean).join(', ')
    return catalogDoc(all, ctx, { costVisible: showCost, filters: f || undefined })
  }
  const resetPage = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(0) }

  return (
    <>
      <PageHeader
        title="Catálogo"
        description="Productos, presentaciones de venta, precios y existencias."
        actions={can('products.manage') && (
          <Button icon={<Plus className="size-4" />} onClick={() => navigate('/productos/nuevo')}>Nuevo producto</Button>
        )}
      />
      <CatalogTabs />

      <Card className="mb-4 p-4">
        <div className="grid gap-3 md:grid-cols-[2fr_1.3fr_1fr_auto] md:items-end">
          <div className="relative">
            <TextField
              label="Buscar"
              type="search"
              placeholder="Nombre, código o código de barras"
              value={search}
              onChange={(e) => resetPage(setSearch)(e.target.value)}
              className="pl-9"
            />
            <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-gray-400" aria-hidden="true" />
          </div>
          <SelectField label="Categoría" value={categoryId} onChange={(e) => resetPage(setCategoryId)(e.target.value)}>
            <option value="">Todas</option>
            {flattenCategories(categories.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </SelectField>
          <SelectField label="Estado" value={status} onChange={(e) => resetPage(setStatus)(e.target.value as ProductFilters['status'])}>
            <option value="active">Activos</option>
            <option value="inactive">Inactivos</option>
            <option value="all">Todos</option>
          </SelectField>
          <label className="flex h-10 items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-ink" checked={lowOnly} onChange={(e) => resetPage(setLowOnly)(e.target.checked)} />
            Solo bajo mínimo
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          {canManage ? (
            <Button size="sm" variant={quick ? 'dark' : 'secondary'} data-testid="quick-edit-toggle"
              icon={quick ? <Check className="size-4" /> : <Pencil className="size-4" />} onClick={() => setEditMode(!quick)}>
              {quick ? 'Terminar edición' : 'Editar precios en la lista'}
            </Button>
          ) : <span />}
          <div data-testid="products-export"><ExportButtons build={exportDoc} /></div>
        </div>
        {quick && (
          <p className="mt-3 rounded-md bg-mist px-3 py-2 text-xs text-graphite">
            Escriba el código, el costo o el precio y pulse Enter (o cambie de casilla): se guarda solo y queda en la bitácora. Esc deshace.
            «Decimales» permite vender por ejemplo 1.5. Cambiar la existencia la deja en ese número (como un conteo) y queda en el kardex.
            Los precios son por unidad base; las demás presentaciones se cambian en la ficha del producto.
          </p>
        )}
      </Card>

      <Card>
        {products.isLoading ? (
          <div className="p-6"><Spinner /></div>
        ) : products.error ? (
          <div className="p-4"><Alert tone="error">{toUserMessage(products.error)}</Alert></div>
        ) : total === 0 ? (
          <EmptyState
            icon={Package}
            title={search || categoryId || lowOnly || status !== 'active' ? 'Sin resultados' : 'Aún no hay productos'}
            description={search || categoryId || lowOnly ? 'Pruebe con otros filtros.' : 'Registre su primer producto para empezar a vender.'}
            action={can('products.manage') && !search && <Button icon={<Plus className="size-4" />} onClick={() => navigate('/productos/nuevo')}>Nuevo producto</Button>}
          />
        ) : (
          <>
            <TableWrap>
              <Table>
                {quick ? (
                  <>
                    <thead>
                      <tr>
                        <Th className="px-3">Producto y código</Th>
                        <Th className="px-2">Unidad</Th>
                        <Th className="px-2 text-right">Existencia</Th>
                        {showCost && <Th className="px-2 text-right">Costo</Th>}
                        <Th className="px-2 text-right">Precio</Th>
                        {showCost && <Th className="px-2 text-right">Ganancia</Th>}
                      </tr>
                    </thead>
                    <tbody className={products.isFetching ? 'opacity-80' : undefined}>
                      {products.data?.rows.map((p) => (
                        <QuickEditRow key={p.id} storeId={store.store_id} row={p} units={units.data ?? []} showCost={showCost} canAdjust={can('inventory.adjust')} currency={store.currency_symbol}
                          onUnitChange={(row, unit) => setUnitChange({ row, unit })} />
                      ))}
                    </tbody>
                  </>
                ) : (<>
                <thead>
                  <tr>
                    <Th>Producto</Th>
                    <Th className={showCost ? "hidden 2xl:table-cell" : "hidden lg:table-cell"}>Categoría</Th>
                    <Th className="text-right">Existencia</Th>
                    <Th className="text-right">Precio</Th>
                    {showCost && <Th className="hidden text-right md:table-cell">Costo prom.</Th>}
                    {showCost && <Th className="hidden text-right xl:table-cell">Ganancia</Th>}
                    {showCost && <Th className="hidden text-right xl:table-cell">%</Th>}
                    <Th className="hidden sm:table-cell">Estado</Th>
                  </tr>
                </thead>
                <tbody className={products.isFetching ? 'opacity-60' : undefined}>
                  {products.data?.rows.map((p) => (
                    <Tr key={p.id} className="cursor-pointer" onClick={() => navigate(`/productos/${p.id}`)}>
                      <Td>
                        <div className="flex items-center gap-3">
                          <ProductThumb url={p.image_path ? thumbs[p.image_path] : undefined} name={p.name ?? ''} />
                          <div className="min-w-0">
                            <Link to={`/productos/${p.id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>{p.name}</Link>
                            <p className="text-xs text-gray-500">{p.sku}{p.barcode ? ` · ${p.barcode}` : ''} · {p.presentations_count} present.</p>
                          </div>
                        </div>
                      </Td>
                      <Td className={showCost ? "hidden text-gray-600 2xl:table-cell" : "hidden text-gray-600 lg:table-cell"}>
                        {p.parent_category_name ? `${p.parent_category_name} › ` : ''}{p.category_name ?? '—'}
                      </Td>
                      <Td className="text-right tabular">
                        {p.track_inventory ? (
                          <span className={p.is_low ? 'font-semibold text-amber-700' : ''}>
                            {p.is_low && <AlertTriangle className="mr-1 inline size-3.5" aria-label="Bajo mínimo" />}
                            {formatQty(p.quantity)} {p.base_unit_symbol}
                          </span>
                        ) : (
                          <span className="text-gray-400">No controla</span>
                        )}
                      </Td>
                      <Td className="whitespace-nowrap text-right tabular">
                        {formatMoney(p.base_price, store.currency_symbol)}
                        <span className="text-xs text-gray-500"> /{p.base_unit_symbol}</span>
                      </Td>
                      {showCost && <Td className="hidden text-right tabular text-gray-600 md:table-cell">{formatMoney(p.avg_cost, store.currency_symbol)}</Td>}
                      {showCost && <ProfitCells price={p.base_price === null ? null : Number(p.base_price)} cost={p.avg_cost === null ? null : Number(p.avg_cost)} currency={store.currency_symbol} className="hidden xl:table-cell" />}
                      <Td className="hidden sm:table-cell">{p.active ? <Badge tone="success">Activo</Badge> : <Badge tone="danger">Inactivo</Badge>}</Td>
                    </Tr>
                  ))}
                </tbody>
                </>)}
              </Table>
            </TableWrap>
            <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm text-gray-600">
              <span>{total} producto{total === 1 ? '' : 's'}</span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" aria-label="Página anterior" disabled={page === 0} onClick={() => setPage((p) => p - 1)} icon={<ChevronLeft className="size-4" />} />
                <span className="tabular">{page + 1} / {pages}</span>
                <Button size="sm" variant="secondary" aria-label="Página siguiente" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} icon={<ChevronRight className="size-4" />} />
              </div>
            </div>
          </>
        )}
      </Card>
      <ConfirmDialog
        open={!!unitChange}
        title={`¿Vender «${unitChange?.row.name ?? ''}» por ${unitChange?.unit.name.toLowerCase() ?? ''}?`}
        message={unitChange ? `La existencia se queda con el mismo número: ${formatQty(unitChange.row.quantity)} ${unitChange.row.base_unit_symbol} pasan a ser ${formatQty(unitChange.row.quantity)} ${unitChange.unit.symbol}. ${unitChange.unit.allows_fraction ? 'Quedará con decimales.' : 'Quedará solo en enteros (puede marcar «Decimales» después).'} El precio no cambia.` : ''}
        confirmLabel="Cambiar unidad"
        loading={changeUnit.isPending}
        onConfirm={() => unitChange && changeUnit.mutate(unitChange)}
        onCancel={() => setUnitChange(null)}
      />
    </>
  )
}

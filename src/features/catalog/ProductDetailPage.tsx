import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { Boxes, Camera, History, ImagePlus, Package, Pencil, Plus, Power, Save, SlidersHorizontal, Sparkles, Trash2 } from 'lucide-react'
import { PhotoDialog } from './photo/PhotoDialog'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { PageLoader, Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { Dialog } from '@/components/ui/Dialog'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field'
import { Table, TableWrap, Td, Th, Tr } from '@/components/ui/Table'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney, formatQty } from '@/lib/format'
import { isValidAmount, parseDecimal } from '@/lib/numbers'
import { formatBytes } from '@/lib/imageCompress'
import { AdjustStockDialog } from '@/features/inventory/AdjustStockDialog'
import { ChangeCostDialog } from './ChangeCostDialog'
import { KardexTable } from '@/features/inventory/KardexTable'
import {
  fetchKardex, fetchPresentations, fetchPriceHistory, fetchProduct, flattenCategories, productImageUrl, removeProductImage,
  changeProductBaseUnit, deleteProduct, deleteProductUnit, setProductActive, updateProduct, uploadProductImage, type PresentationRow,
} from './catalog.service'
import { catalogKeys, useCategories, useSupplierOptions, useUnits } from './hooks'
import { PresentationDialog } from './PresentationDialog'
import { breakdown, inPresentation, pricePerBase } from './unitMath'
import { useScanHandler } from '@/features/scanner/scanContext'
import { beep } from '@/features/scanner/feedback'
import { BackLink } from '@/components/ui/BackLink'
import { canGoBack } from '@/lib/history'

type ProductData = Awaited<ReturnType<typeof fetchProduct>>

export function ProductDetailPage() {
  const { id = '' } = useParams()
  const store = useStore()
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const units = useUnits(store.store_id)
  const product = useQuery({ queryKey: catalogKeys.product(store.store_id, id), queryFn: () => fetchProduct(store.store_id, id) })
  const presentations = useQuery({ queryKey: catalogKeys.presentations(id), queryFn: () => fetchPresentations(id) })
  const prices = useQuery({ queryKey: catalogKeys.prices(id), queryFn: () => fetchPriceHistory(id) })
  const kardex = useQuery({
    queryKey: [...catalogKeys.kardex(store.store_id), 'product', id],
    queryFn: () => fetchKardex(store.store_id, { productId: id, type: '', from: '', to: '', page: 0, pageSize: 10 }, store.timezone),
    enabled: can('inventory.view'),
  })
  const [presDialog, setPresDialog] = useState<{ p: PresentationRow | null } | null>(null)
  const [editing, setEditing] = useState(false)
  const [adjusting, setAdjusting] = useState<false | 'quick' | 'full'>(false)
  const [confirmToggle, setConfirmToggle] = useState(false)
  const [changingCost, setChangingCost] = useState(false)
  const [deletingPres, setDeletingPres] = useState<PresentationRow | null>(null)
  const [deleting, setDeleting] = useState(false)
  const canManage = can('products.manage')

  const removePres = useSafeMutation({
    mutationFn: (pu: PresentationRow) => deleteProductUnit(store.store_id, pu.id),
    onSuccess: () => {
      toast.success('Presentación eliminada.')
      setDeletingPres(null)
      void qc.invalidateQueries({ queryKey: catalogKeys.presentations(id) })
      void qc.invalidateQueries({ queryKey: catalogKeys.product(store.store_id, id) })
      void qc.invalidateQueries({ queryKey: catalogKeys.products(store.store_id) })
      void qc.invalidateQueries({ queryKey: ['pos-products', store.store_id] })
    },
    onError: (e) => { toast.error(toUserMessage(e)); setDeletingPres(null) },
  })

  const toggle = useSafeMutation({
    mutationFn: () => setProductActive(id, !product.data?.active),
    onSuccess: () => {
      toast.success(product.data?.active ? 'Producto desactivado.' : 'Producto activado.')
      setConfirmToggle(false)
      void qc.invalidateQueries({ queryKey: catalogKeys.product(store.store_id, id) })
      void qc.invalidateQueries({ queryKey: catalogKeys.products(store.store_id) })
    },
    onError: (e) => { toast.error(toUserMessage(e)); setConfirmToggle(false) },
  })

  if (product.isLoading) return <PageLoader />
  if (product.error || !product.data) {
    return <EmptyState icon={Package} title="Producto no disponible" description={toUserMessage(product.error)} action={<Link to="/productos"><Button variant="secondary">Volver al catálogo</Button></Link>} />
  }
  const p = product.data
  const sym = store.currency_symbol
  const baseUnit = units.data?.find((u) => u.id === p.base_unit_id)
  const unitSymbol = (unitId: string) => units.data?.find((u) => u.id === unitId)?.symbol ?? ''
  const qty = Number(p.quantity ?? 0)
  const activePres = (presentations.data ?? []).filter((x) => x.active)
  const basePres = activePres.find((x) => x.is_base)

  return (
    <>
      <BackLink fallback="/productos" label="Volver a Productos" />
      <PageHeader
        title={p.name ?? ''}
        description={<>{p.sku}{p.barcode ? ` · ${p.barcode}` : ''}{p.category_name ? ` · ${p.parent_category_name ? `${p.parent_category_name} › ` : ''}${p.category_name}` : ''}</>}
        actions={
          <>
            {canManage && <Button variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>Editar</Button>}
            {can('inventory.adjust') && p.track_inventory && <Button icon={<SlidersHorizontal className="size-4" />} onClick={() => setAdjusting('full')}>Ajustar inventario</Button>}
          </>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        {p.active ? <Badge tone="success">Activo</Badge> : <Badge tone="danger">Inactivo</Badge>}
        {!p.track_inventory && <Badge>No controla inventario</Badge>}
        {p.is_low && <Badge tone="warning">Bajo el mínimo</Badge>}
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          <div className={`grid gap-4 sm:grid-cols-2 ${p.avg_cost !== null ? '2xl:grid-cols-4' : 'lg:grid-cols-3'}`}>
            <Card className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Existencia</p>
              <p className={`mt-2 text-2xl font-bold tabular ${p.is_low ? 'text-amber-700' : ''}`}>{p.track_inventory ? `${formatQty(qty)} ${p.base_unit_symbol}` : '—'}</p>
              {p.track_inventory && activePres.length > 1 && (
                <p className="mt-1 text-xs text-gray-500">{breakdown(qty, activePres.filter((x) => !x.is_base).map((x) => ({ factor: Number(x.factor), symbol: unitSymbol(x.unit_id) || x.name })), p.base_unit_symbol ?? '')}</p>
              )}
              {can('inventory.adjust') && p.track_inventory && (
                <Button size="sm" className="mt-3 w-full" icon={<Plus className="size-4" />} onClick={() => setAdjusting('quick')} data-testid="quick-add-stock">Agregar existencia</Button>
              )}
            </Card>
            <Card className="p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Mínimo</p>
              <p className="mt-2 text-2xl font-bold tabular">{formatQty(p.min_stock)} {p.base_unit_symbol}</p>
            </Card>
            {p.avg_cost !== null && (
              <Card className="p-4" data-testid="card-cost">
                <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Lo compró a</p>
                <p className="mt-2 text-2xl font-bold tabular">{formatMoney(p.avg_cost, sym)}</p>
                <p className="mt-1 text-xs text-gray-500">
                  costo promedio por {p.base_unit_symbol}
                  {p.track_inventory && ` · valor ${formatMoney(Math.max(qty, 0) * Number(p.avg_cost), sym)}`}
                </p>
                {canManage && can('products.view_cost') && (
                  <Button size="sm" variant="secondary" className="mt-3 w-full" icon={<Pencil className="size-4" />} onClick={() => setChangingCost(true)} data-testid="change-cost">Cambiar costo</Button>
                )}
              </Card>
            )}
            <Card className="p-4" data-testid="card-price">
              <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Lo vende a</p>
              <p className="mt-2 text-2xl font-bold tabular">{formatMoney(p.base_price, sym)}</p>
              <p className="mt-1 text-xs text-gray-500">
                por {p.base_unit_symbol}
                {p.avg_cost !== null && Number(p.avg_cost) > 0 && (() => {
                  const gain = Number(p.base_price) - Number(p.avg_cost)
                  return <> · <span className={gain < 0 ? 'font-semibold text-red-700' : 'font-semibold text-emerald-700'}>{gain < 0 ? 'pierde' : 'gana'} {formatMoney(Math.abs(gain), sym)} ({Math.round((gain / Number(p.avg_cost)) * 100)}%)</span></>
                })()}
              </p>
              {canManage && baseUnit && basePres && (
                <Button size="sm" variant="secondary" className="mt-3 w-full" icon={<Pencil className="size-4" />} onClick={() => setPresDialog({ p: basePres })} data-testid="change-price">Cambiar precio</Button>
              )}
            </Card>
          </div>

          <Card>
            <CardHeader
              title="Presentaciones y precios"
              description="Cada presentación descuenta del inventario su equivalente en unidad base."
              actions={canManage && baseUnit && <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => setPresDialog({ p: null })}>Agregar</Button>}
            />
            {presentations.isLoading ? <div className="p-6"><Spinner /></div> : presentations.error ? (
              <div className="p-4"><Alert tone="error">{toUserMessage(presentations.error)}</Alert></div>
            ) : (
              <TableWrap>
                <Table>
                  <thead>
                    <tr><Th>Presentación</Th><Th className="text-right">Equivale a</Th><Th className="text-right">Precio</Th><Th className="hidden text-right md:table-cell">Por {p.base_unit_symbol}</Th>
                      {p.track_inventory && <Th className="hidden text-right sm:table-cell">Disponible</Th>}<Th className="text-right" /></tr>
                  </thead>
                  <tbody>
                    {presentations.data?.map((x) => (
                      <Tr key={x.id} className={x.active ? undefined : 'opacity-50'}>
                        <Td>
                          <p className="font-medium">{x.name} {x.is_base && <Badge tone="brand">Base</Badge>} {!x.active && <Badge tone="danger">Inactiva</Badge>}</p>
                          <p className="text-xs text-gray-500">{x.allows_fraction ? 'Admite fracciones' : 'Solo enteros'}{x.barcode ? ` · ${x.barcode}` : ''}</p>
                        </Td>
                        <Td className="text-right tabular">{formatQty(x.factor, 6)} {p.base_unit_symbol}</Td>
                        <Td className="text-right font-semibold tabular">{formatMoney(x.price, sym)}</Td>
                        <Td className="hidden text-right tabular text-gray-600 md:table-cell">{formatMoney(pricePerBase(Number(x.price), Number(x.factor)), sym)}</Td>
                        {p.track_inventory && <Td className="hidden text-right tabular text-gray-600 sm:table-cell">{formatQty(inPresentation(qty, Number(x.factor)), 2)}</Td>}
                        <Td className="text-right">
                          {canManage && baseUnit && <Button size="sm" variant="ghost" aria-label={`Editar ${x.name}`} icon={<Pencil className="size-3.5" />} onClick={() => setPresDialog({ p: x })} />}
                          {canManage && !x.is_base && <Button size="sm" variant="ghost" aria-label={`Eliminar ${x.name}`} data-testid="delete-presentation" icon={<Trash2 className="size-3.5 text-red-600" />} onClick={() => setDeletingPres(x)} />}
                        </Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </TableWrap>
            )}
          </Card>

          {can('inventory.view') && (
            <Card>
              <CardHeader
                title="Últimos movimientos (kardex)"
                actions={<Link to={`/inventario?vista=kardex&producto=${id}`}><Button size="sm" variant="ghost">Ver todo</Button></Link>}
              />
              {kardex.isLoading ? <div className="p-6"><Spinner /></div> : kardex.error ? (
                <div className="p-4"><Alert tone="error">{toUserMessage(kardex.error)}</Alert></div>
              ) : (kardex.data?.rows.length ?? 0) === 0 ? (
                <EmptyState icon={Boxes} title="Sin movimientos" description="Las ventas, compras y ajustes aparecerán aquí." />
              ) : (
                <KardexTable rows={kardex.data?.rows ?? []} costVisible={kardex.data?.cost_visible ?? false} showProduct={false} timeZone={store.timezone} currency={sym} />
              )}
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <ProductImage storeId={store.store_id} product={p} canManage={canManage} />
          {p.description && (
            <Card><CardHeader title="Descripción" /><CardBody><p className="whitespace-pre-line text-sm text-graphite">{p.description}</p></CardBody></Card>
          )}
          <Card>
            <CardHeader title="Historial de precios" />
            {prices.isLoading ? <div className="p-6"><Spinner /></div> : (prices.data?.length ?? 0) === 0 ? (
              <EmptyState icon={History} title="Sin cambios" />
            ) : (
              <ul className="divide-y divide-line text-sm">
                {prices.data?.map((h) => (
                  <li key={h.id} className="flex items-center justify-between gap-3 px-5 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{h.presentation}</p>
                      <p className="text-xs text-gray-500">{formatDateTime(h.created_at, store.timezone)}</p>
                    </div>
                    <p className="whitespace-nowrap text-right tabular">
                      {h.previous_price !== null && <span className="text-gray-400 line-through">{formatMoney(h.previous_price, sym)}</span>}{' '}
                      <span className="font-semibold">{formatMoney(h.price, sym)}</span>
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {canManage && (
            <Button variant={p.active ? 'secondary' : 'primary'} className="w-full" icon={<Power className="size-4" />} onClick={() => setConfirmToggle(true)}>
              {p.active ? 'Desactivar producto' : 'Activar producto'}
            </Button>
          )}
          {canManage && (
            <Button variant="ghost" className="w-full text-red-700 hover:bg-red-50" icon={<Trash2 className="size-4" />} data-testid="delete-product" onClick={() => setDeleting(true)}>
              Eliminar producto
            </Button>
          )}
        </div>
      </div>

      {presDialog && baseUnit && units.data && (
        <PresentationDialog
          key={presDialog.p?.id ?? 'new'}
          storeId={store.store_id}
          productId={id}
          baseUnit={baseUnit}
          units={units.data}
          existing={presentations.data ?? []}
          presentation={presDialog.p}
          currency={sym}
          onClose={() => setPresDialog(null)}
        />
      )}
      {editing && <ProductEditDialog product={p} storeId={store.store_id} baseAllowsFraction={!!basePres?.allows_fraction} onClose={() => setEditing(false)} />}
      {changingCost && p.avg_cost !== null && (
        <ChangeCostDialog storeId={store.store_id} productId={id} name={p.name ?? ''} currentCost={Number(p.avg_cost)} basePrice={Number(p.base_price)}
          baseSymbol={p.base_unit_symbol ?? ''} presentations={activePres} currency={sym} onClose={() => setChangingCost(false)} />
      )}
      {adjusting && (
        <AdjustStockDialog storeId={store.store_id} quick={adjusting === 'quick'} product={{ id, name: p.name ?? '', quantity: qty, base_unit_symbol: p.base_unit_symbol ?? '' }} onClose={() => setAdjusting(false)} />
      )}
      <ConfirmDialog
        open={!!deletingPres}
        title={`¿Eliminar la presentación «${deletingPres?.name ?? ''}»?`}
        message="Ya no se podrá vender ni comprar en esta presentación. Las ventas pasadas no cambian y el inventario sigue igual."
        tone="danger"
        confirmLabel="Eliminar presentación"
        loading={removePres.isPending}
        onConfirm={() => deletingPres && removePres.mutate(deletingPres)}
        onCancel={() => setDeletingPres(null)}
      />
      {deleting && (
        <DeleteProductDialog storeId={store.store_id} productId={id} name={p.name ?? ''}
          stock={p.track_inventory && qty !== 0 ? `${formatQty(qty)} ${p.base_unit_symbol ?? ''}` : null}
          onClose={() => setDeleting(false)} />
      )}
      <ConfirmDialog
        open={confirmToggle}
        title={p.active ? 'Desactivar producto' : 'Activar producto'}
        message={p.active ? 'No aparecerá en el punto de venta. Su historial y existencias se conservan.' : 'El producto volverá a estar disponible para la venta.'}
        tone={p.active ? 'danger' : 'primary'}
        confirmLabel={p.active ? 'Desactivar' : 'Activar'}
        loading={toggle.isPending}
        onConfirm={() => toggle.mutate()}
        onCancel={() => setConfirmToggle(false)}
      />
    </>
  )
}

function ProductImage({ storeId, product, canManage }: { storeId: string; product: ProductData; canManage: boolean }) {
  const qc = useQueryClient()
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const url = useQuery({
    queryKey: ['product-image', product.image_path],
    queryFn: () => productImageUrl(product.image_path as string),
    enabled: !!product.image_path,
    staleTime: 50 * 60_000,
  })
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: catalogKeys.product(storeId, product.id as string) })
    void qc.invalidateQueries({ queryKey: catalogKeys.products(storeId) })
    void qc.invalidateQueries({ queryKey: ['pos-products', storeId] })
  }
  const upload = useSafeMutation({
    mutationFn: (file: File) => uploadProductImage(storeId, product.id as string, file, product.image_path),
    onSuccess: (r) => {
      toast.success(`Imagen guardada: ${formatBytes(r.bytes)}${r.originalBytes > r.bytes * 1.5 ? ` (la foto pesaba ${formatBytes(r.originalBytes)})` : ''}.`)
      refresh()
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const remove = useSafeMutation({
    mutationFn: () => removeProductImage(product.id as string, product.image_path as string),
    onSuccess: () => { setConfirmRemove(false); toast.success('Imagen quitada.'); refresh() },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const [photo, setPhoto] = useState<{ initial: File | null } | null>(null)
  const [loadingCurrent, setLoadingCurrent] = useState(false)
  const editCurrent = async () => {
    if (!url.data) return
    setLoadingCurrent(true)
    try {
      const res = await fetch(url.data)
      if (!res.ok) throw new Error()
      const blob = await res.blob()
      setPhoto({ initial: new File([blob], 'actual.jpg', { type: blob.type || 'image/jpeg' }) })
    } catch { toast.error('No se pudo abrir la foto actual. Revise el internet.') }
    finally { setLoadingCurrent(false) }
  }
  if (!product.image_path && !canManage) return null
  const busy = upload.isPending || remove.isPending || loadingCurrent
  return (
    <Card className="overflow-hidden">
      <div className="relative grid aspect-[4/3] place-items-center bg-mist">
        {url.data ? <img src={url.data} alt={product.name ?? 'Producto'} className="size-full object-contain" /> :
          url.isLoading ? <Spinner /> : <Package className="size-12 text-gray-300" aria-hidden="true" />}
        {upload.isPending && (
          <div className="absolute inset-0 grid place-items-center bg-white/80 text-sm font-medium text-graphite">
            <span className="flex items-center gap-2"><Spinner className="size-4" /> Comprimiendo y subiendo…</span>
          </div>
        )}
      </div>
      {canManage && (
        <div className="space-y-2 border-t border-line p-3">
          <input ref={input} type="file" accept="image/*" className="hidden" aria-label="Elegir imagen del producto"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) setPhoto({ initial: f }); e.target.value = '' }} />
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" size="sm" disabled={busy} icon={<Camera className="size-4" />} onClick={() => setPhoto({ initial: null })}>Tomar foto</Button>
            <Button variant="secondary" size="sm" loading={upload.isPending} disabled={busy} icon={<ImagePlus className="size-4" />} onClick={() => input.current?.click()}>
              {product.image_path ? 'Cambiar' : 'Subir imagen'}
            </Button>
            {product.image_path && (
              <Button variant="secondary" size="sm" loading={loadingCurrent} disabled={busy || !url.data} icon={<Sparkles className="size-4" />} onClick={() => void editCurrent()}>Mejorar / editar</Button>
            )}
            {product.image_path && (
              <Button variant="ghost" size="sm" disabled={busy} icon={<Trash2 className="size-4" />} onClick={() => setConfirmRemove(true)}>Quitar</Button>
            )}
          </div>
          {photo && <PhotoDialog initial={photo.initial} onClose={() => setPhoto(null)} onDone={(f) => { setPhoto(null); upload.mutate(f) }} />}
          <p className="text-center text-xs text-gray-500">Tome una foto o elija una. Se achica sola para ahorrar espacio.</p>
        </div>
      )}
      <ConfirmDialog open={confirmRemove} title="¿Quitar la imagen?" message="El producto quedará sin foto. Puede subir otra cuando quiera."
        confirmLabel="Quitar imagen" tone="danger" loading={remove.isPending} onConfirm={() => remove.mutate()} onCancel={() => setConfirmRemove(false)} />
    </Card>
  )
}

function ProductEditDialog({ product, storeId, baseAllowsFraction, onClose }: {
  product: ProductData; storeId: string; baseAllowsFraction: boolean; onClose: () => void
}) {
  const toast = useToast()
  const qc = useQueryClient()
  const { can } = useAuth()
  const units = useUnits(storeId)
  const [unitId, setUnitId] = useState(product.base_unit_id ?? '')
  const [fraction, setFraction] = useState(baseAllowsFraction)
  const unit = units.data?.find((u) => u.id === unitId)
  const unitChanged = unitId !== product.base_unit_id
  const baseChanged = unitChanged || fraction !== baseAllowsFraction
  const categories = useCategories(storeId)
  const suppliers = useSupplierOptions(storeId, can('suppliers.view'))
  const [name, setName] = useState(product.name ?? '')
  const [sku, setSku] = useState(product.sku ?? '')
  const [barcode, setBarcode] = useState(product.barcode ?? '')
  // Lector de código de barras: el código va al campo «Código de barras», esté donde esté el cursor.
  useScanHandler(({ code }) => { setBarcode(code); beep('ok') })
  const [description, setDescription] = useState(product.description ?? '')
  const [categoryId, setCategoryId] = useState(product.category_id ?? '')
  const [supplierId, setSupplierId] = useState(product.supplier_id ?? '')
  const [minStock, setMinStock] = useState(String(product.min_stock ?? 0))
  const [track, setTrack] = useState(product.track_inventory ?? true)
  const [error, setError] = useState<string | null>(null)

  const save = useSafeMutation({
    mutationFn: () => updateProduct(product.id as string, {
      name, sku, barcode, description, category_id: categoryId, supplier_id: supplierId,
      base_unit_id: product.base_unit_id as string, min_stock: parseDecimal(minStock) ?? 0, track_inventory: track, active: product.active ?? true,
    }).then(() => baseChanged ? changeProductBaseUnit(storeId, product.id as string, unitId, fraction) : undefined),
    onSuccess: () => {
      toast.success('Producto actualizado.')
      // La unidad base afecta al producto, sus presentaciones, el punto de venta y el kardex.
      void qc.invalidateQueries()
      onClose()
    },
  })

  const submit = () => {
    if (name.trim().length < 2) return setError('El nombre debe tener al menos 2 caracteres.')
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(sku.trim())) return setError('Código (SKU) no válido.')
    if (barcode.trim() && !/^[A-Za-z0-9-]{4,64}$/.test(barcode.trim())) return setError('Código de barras no válido.')
    if (!isValidAmount(parseDecimal(minStock) ?? 0, 4)) return setError('Existencia mínima no válida.')
    if (!unit) return setError('Elija la unidad base.')
    if (fraction && !unit.allows_fraction) return setError(`La unidad ${unit.name} no admite decimales.`)
    setError(null)
    save.mutate()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      busy={save.isPending}
      size="lg"
      title="Editar producto"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={submit} loading={save.isPending} icon={<Save className="size-4" />}>Guardar</Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {(error || save.error) && <Alert tone="error" className="sm:col-span-2">{error ?? toUserMessage(save.error)}</Alert>}
        <TextField label="Nombre" required value={name} onChange={(e) => setName(e.target.value)} maxLength={160} containerClassName="sm:col-span-2" />
        <TextField label="Código (SKU)" required value={sku} onChange={(e) => setSku(e.target.value)} maxLength={40} />
        <TextField label="Código de barras" value={barcode} onChange={(e) => setBarcode(e.target.value)} maxLength={64} data-barcode-field="" hint="Escanee el código con el lector o escríbalo." />
        <SelectField label="Categoría" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">— Sin categoría —</option>
          {flattenCategories(categories.data ?? []).filter((c) => c.active || c.id === categoryId).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </SelectField>
        <SelectField label="Proveedor habitual" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
          <option value="">— Ninguno —</option>
          {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </SelectField>
        <TextField label={`Existencia mínima (${product.base_unit_symbol})`} inputMode="decimal" value={minStock} onChange={(e) => setMinStock(e.target.value)} />
        <div className="space-y-2">
          <SelectField label="Unidad base (cómo se vende y se cuenta)" value={unitId} data-testid="base-unit"
            onChange={(e) => {
              setUnitId(e.target.value)
              const u = units.data?.find((x) => x.id === e.target.value)
              setFraction(!!u?.allows_fraction)
            }}>
            {(units.data ?? []).filter((u) => u.active || u.id === product.base_unit_id).map((u) => (
              <option key={u.id} value={u.id}>{u.name} ({u.symbol})</option>
            ))}
          </SelectField>
          <label className={`flex items-center gap-2 text-sm ${unit?.allows_fraction ? '' : 'text-gray-400'}`}>
            <input type="checkbox" className="size-4 accent-ink" data-testid="base-fraction" checked={fraction}
              disabled={!unit?.allows_fraction} onChange={(e) => setFraction(e.target.checked)} />
            Permite decimales (ej. 1.5 {unit?.symbol ?? ''})
          </label>
        </div>
        {baseChanged && (
          <Alert tone="warning" className="sm:col-span-2">
            {unitChanged
              ? <>La existencia se queda con el mismo número: {formatQty(Number(product.quantity ?? 0))} {product.base_unit_symbol} pasan a ser {formatQty(Number(product.quantity ?? 0))} {unit?.symbol}. La presentación base se llamará «{unit?.name}». Revise el precio después de guardar.</>
              : fraction ? <>Desde ahora se podrá vender con decimales (por ejemplo 1.5 {unit?.symbol}).</> : <>Desde ahora solo se venderán cantidades enteras.</>}
          </Alert>
        )}
        <TextAreaField label="Descripción" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} containerClassName="sm:col-span-2" />
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" className="size-4 accent-ink" checked={track} onChange={(e) => setTrack(e.target.checked)} />
          Controlar inventario
        </label>
      </div>
    </Dialog>
  )
}

function DeleteProductDialog({ storeId, productId, name, stock, onClose }: {
  storeId: string; productId: string; name: string; stock: string | null; onClose: () => void
}) {
  const qc = useQueryClient()
  const toast = useToast()
  const navigate = useNavigate()
  const [reason, setReason] = useState('')
  const del = useSafeMutation({
    mutationFn: () => deleteProduct(storeId, productId, reason),
    onSuccess: () => {
      toast.success(`«${name}» eliminado.`)
      void qc.invalidateQueries()
      // Vuelve a la lista como «Volver» (conserva búsqueda y posición).
      if (canGoBack()) navigate(-1)
      else navigate('/productos', { replace: true })
    },
  })
  return (
    <Dialog
      open
      onClose={onClose}
      busy={del.isPending}
      title="¿Eliminar este producto?"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button variant="danger" loading={del.isPending} icon={<Trash2 className="size-4" />} data-testid="delete-product-confirm" onClick={() => del.mutate()}>Eliminar</Button>
        </>
      }
    >
      <div className="space-y-4">
        {del.error && <Alert tone="error">{toUserMessage(del.error)}</Alert>}
        <p className="text-sm text-graphite">
          <span className="font-semibold">{name}</span> desaparecerá de Productos y del punto de venta. Las ventas, compras y el kardex
          de este producto se conservan.
        </p>
        {stock && (
          <Alert tone="warning">Tiene {stock} en existencia: el inventario quedará en 0 y se anotará en el kardex.</Alert>
        )}
        <p className="text-xs text-gray-500">Si solo quiere dejar de venderlo por un tiempo, use «Desactivar producto».</p>
        <TextField label="Motivo (opcional)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Ej.: producto repetido" />
      </div>
    </Dialog>
  )
}

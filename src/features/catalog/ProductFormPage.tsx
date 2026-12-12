import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { Camera, ImageIcon, ImagePlus, Plus, Save, Sparkles, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { PageLoader } from '@/components/ui/Spinner'
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { formatMoney, formatQty } from '@/lib/format'
import { isValidAmount, newOpId, parseDecimal } from '@/lib/numbers'
import { createProduct, flattenCategories, setProductCost, uploadProductImage, type NewPresentation } from './catalog.service'
import { catalogKeys, useCategories, useSupplierOptions, useUnits } from './hooks'
import { conversionFactor, pricePerBase } from './unitMath'
import { useScanHandler } from '@/features/scanner/scanContext'
import { beep } from '@/features/scanner/feedback'
import { BarcodeAssist } from './BarcodeAssist'
import { useBarcodeAssist } from './useBarcodeAssist'
import { PhotoDialog } from './photo/PhotoDialog'
import { BackLink } from '@/components/ui/BackLink'

interface PresRow { key: string; unit_id: string; name: string; factor: string; price: string; allows_fraction: boolean }

export function ProductFormPage() {
  const store = useStore()
  const { can, offlineSession } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const qc = useQueryClient()
  const units = useUnits(store.store_id)
  const categories = useCategories(store.store_id)
  const suppliers = useSupplierOptions(store.store_id, can('suppliers.view'))
  const canStock = can('inventory.adjust')
  const canCost = can('products.view_cost')

  const [opId] = useState(newOpId)
  const [name, setName] = useState('')
  const [sku, setSku] = useState('')
  const [params] = useSearchParams()
  // Desde el punto de venta: «Registrar producto con este código».
  const [barcode, setBarcode] = useState(() => params.get('barcode') ?? '')
  const [description, setDescription] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [supplierId, setSupplierId] = useState('')
  const [baseUnitId, setBaseUnitId] = useState('')
  const [basePrice, setBasePrice] = useState('')
  const [baseFraction, setBaseFraction] = useState<boolean | null>(null)
  const [minStock, setMinStock] = useState('0')
  const [track, setTrack] = useState(true)
  const [pres, setPres] = useState<PresRow[]>([])
  const [initialQty, setInitialQty] = useState('')
  const [initialCost, setInitialCost] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})

  const unitList = (units.data ?? []).filter((u) => u.active)
  const baseUnit = unitList.find((u) => u.id === baseUnitId)
  const effectiveBaseFraction = baseFraction ?? baseUnit?.allows_fraction ?? false

  const [image, setImage] = useState<File | null>(null)
  const preview = useMemo(() => (image ? URL.createObjectURL(image) : null), [image])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])
  const imageInput = useRef<HTMLInputElement>(null)
  const [photo, setPhoto] = useState<{ initial: File | null } | null>(null)

  // Al escanear o escribir el código: avisa si ya existe y, si no, busca sus datos en internet.
  const assist = useBarcodeAssist({
    storeId: store.store_id,
    offline: !!offlineSession,
    snapshot: () => ({ name, description, image }),
    fill: (p) => {
      if (p.name !== undefined) setName(p.name)
      if (p.description !== undefined) setDescription(p.description)
      if (p.image !== undefined) setImage(p.image)
    },
  })
  // Lector de código de barras: el código va al campo «Código de barras», esté donde esté el cursor.
  useScanHandler(({ code }) => { setBarcode(code); beep('ok'); void assist.check(code) })
  useEffect(() => {
    const first = params.get('barcode')
    if (!first) return
    const t = setTimeout(() => void assist.check(first), 0)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const save = useSafeMutation({
    // Primero el producto (idempotente); luego la foto. Si la foto falla, el producto ya quedó guardado.
    mutationFn: async ({ input, cost }: { input: Parameters<typeof createProduct>[1]; cost: number | null }) => {
      const id = await createProduct(store.store_id, input)
      // Sin existencia inicial, el costo se guarda aparte (con existencia va en el kardex).
      if (cost !== null && cost > 0 && input.initial_cost == null) await setProductCost(store.store_id, id, cost, 'Costo al crear el producto')
      let imageError: string | null = null
      if (image) {
        try { await uploadProductImage(store.store_id, id, image, null) } catch (e) { imageError = toUserMessage(e) }
      }
      return { id, imageError }
    },
    onSuccess: ({ id, imageError }) => {
      if (imageError) toast.error(`Producto registrado, pero la imagen no se subió: ${imageError} Súbala desde la ficha del producto.`)
      else toast.success('Producto registrado.')
      void qc.invalidateQueries({ queryKey: catalogKeys.products(store.store_id) })
      void qc.invalidateQueries({ queryKey: ['dashboard', store.store_id] })
      navigate(`/productos/${id}`, { replace: true })
    },
  })

  if (units.isLoading || categories.isLoading) return <PageLoader />

  const factorFor = (r: PresRow): { value: number | null; locked: boolean } => {
    if (!baseUnitId || !r.unit_id) return { value: null, locked: false }
    const conv = conversionFactor(unitList, r.unit_id, baseUnitId)
    if (conv !== null) return { value: conv, locked: true }
    const f = parseDecimal(r.factor)
    return { value: f !== null && !Number.isNaN(f) && f > 0 ? f : null, locked: false }
  }

  const updateRow = (key: string, patch: Partial<PresRow>) => setPres((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    const price = parseDecimal(basePrice)
    const min = parseDecimal(minStock) ?? 0
    const qty = parseDecimal(initialQty)
    const cost = parseDecimal(initialCost)
    if (name.trim().length < 2) errs.name = 'Escriba el nombre del producto (mín. 2 caracteres).'
    if (sku.trim() && !/^[A-Za-z0-9._-]{1,40}$/.test(sku.trim())) errs.sku = 'Solo letras, números, punto, guion y guion bajo (máx. 40).'
    if (barcode.trim() && !/^[A-Za-z0-9-]{4,64}$/.test(barcode.trim())) errs.barcode = 'Código de barras no válido (4 a 64 caracteres).'
    if (!baseUnitId) errs.baseUnit = 'Seleccione la unidad base de inventario.'
    if (!isValidAmount(price, 2)) errs.basePrice = 'Precio no válido (número ≥ 0, máx. 2 decimales).'
    if (!isValidAmount(min, 4)) errs.minStock = 'Mínimo no válido.'
    if (qty !== null && !isValidAmount(qty, 4)) errs.initialQty = 'Cantidad no válida.'
    else if (qty !== null && qty > 0 && !effectiveBaseFraction && !Number.isInteger(qty)) errs.initialQty = 'La unidad base no admite fracciones.'
    if (cost !== null && !isValidAmount(cost, 6)) errs.initialCost = 'Costo no válido.'
    const presentations: NewPresentation[] = []
    const names = new Set([baseUnit?.name.toLowerCase()])
    pres.forEach((r, i) => {
      const f = factorFor(r)
      const p = parseDecimal(r.price)
      if (!r.unit_id) errs[`pres${i}`] = 'Seleccione la unidad.'
      else if (r.name.trim().length < 1) errs[`pres${i}`] = 'Escriba el nombre de la presentación.'
      else if (names.has(r.name.trim().toLowerCase())) errs[`pres${i}`] = 'Nombre repetido.'
      else if (f.value === null) errs[`pres${i}`] = `Indique cuántos ${baseUnit?.symbol ?? 'unidades base'} contiene.`
      else if (!isValidAmount(p, 2)) errs[`pres${i}`] = 'Precio no válido.'
      names.add(r.name.trim().toLowerCase())
      if (r.unit_id && f.value !== null && isValidAmount(p, 2)) {
        presentations.push({ unit_id: r.unit_id, name: r.name.trim(), factor: f.locked ? null : f.value, price: p, allows_fraction: r.allows_fraction, barcode: null })
      }
    })
    setErrors(errs)
    if (Object.keys(errs).length > 0) return
    save.mutate({ cost: canCost ? cost : null, input: {
      name: name.trim(), sku: sku.trim(), barcode: barcode.trim(), description: description.trim(),
      category_id: categoryId, supplier_id: supplierId, base_unit_id: baseUnitId,
      min_stock: min, track_inventory: track, active: true,
      base_price: price as number, base_allows_fraction: effectiveBaseFraction,
      presentations,
      initial_qty: track && canStock && qty ? qty : null,
      initial_cost: track && canStock && canCost && qty ? cost : null,
      client_op_id: opId,
    } })
  }

  return (
    <form onSubmit={submit} noValidate>
      <BackLink fallback="/productos" />
      <PageHeader
        title="Nuevo producto"
        description="La existencia se guarda en la unidad base; las presentaciones se convierten automáticamente."
      />
      {save.error && <Alert tone="error" className="mb-4">{toUserMessage(save.error)}</Alert>}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader title="Información general" />
            <CardBody className="grid gap-4 sm:grid-cols-2">
              <TextField label="Nombre" required value={name} onChange={(e) => setName(e.target.value)} error={errors.name} maxLength={160} containerClassName="sm:col-span-2" autoFocus />
              <TextField label="Código (SKU)" value={sku} onChange={(e) => setSku(e.target.value)} error={errors.sku} hint="Déjelo vacío para generarlo automáticamente." maxLength={40} />
              <TextField label="Código de barras" value={barcode} onChange={(e) => setBarcode(e.target.value)} error={errors.barcode} maxLength={64} data-barcode-field="" hint="Escanéelo: si está en internet, se llenan los datos solos." onBlur={() => void assist.check(barcode)} />
              <BarcodeAssist state={assist.state} onApplyAll={assist.applyAll} onUndo={assist.undo} onRetry={() => void assist.check(barcode, true)} />
              <SelectField label="Categoría" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">— Sin categoría —</option>
                {flattenCategories((categories.data ?? []).filter((c) => c.active)).map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </SelectField>
              <SelectField label="Proveedor habitual" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} disabled={!suppliers.data?.length}
                hint={suppliers.data && suppliers.data.length === 0 ? 'Los proveedores se registran en la Fase 5.' : undefined}>
                <option value="">— Ninguno —</option>
                {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </SelectField>
              <TextAreaField label="Descripción" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} containerClassName="sm:col-span-2" />
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Unidad base y precio" description="Unidad en la que se cuenta el inventario (p. ej. libra para concentrados, unidad para jeringas)." />
            <CardBody className="grid gap-4 sm:grid-cols-2">
              <SelectField label="Unidad base" required value={baseUnitId} error={errors.baseUnit}
                onChange={(e) => { setBaseUnitId(e.target.value); setBaseFraction(null) }}>
                <option value="">Seleccione…</option>
                {unitList.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.symbol})</option>)}
              </SelectField>
              <TextField label={`Precio por ${baseUnit?.name.toLowerCase() ?? 'unidad base'}`} required inputMode="decimal" value={basePrice}
                onChange={(e) => setBasePrice(e.target.value)} error={errors.basePrice} placeholder="0.00" />
              {canCost && (
                <TextField label={`Costo por ${baseUnit?.name.toLowerCase() ?? 'unidad base'} (lo que le costó)`} inputMode="decimal" value={initialCost}
                  onChange={(e) => setInitialCost(e.target.value)} error={errors.initialCost} placeholder="0.00" data-testid="new-product-cost"
                  hint="Sirve para calcular la ganancia." />
              )}
              <TextField label={`Existencia mínima (${baseUnit?.symbol ?? 'unidad base'})`} inputMode="decimal" value={minStock}
                onChange={(e) => setMinStock(e.target.value)} error={errors.minStock} hint="Se alerta cuando la existencia llega a este valor." />
              <div className="space-y-2 pt-6 text-sm">
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="size-4 accent-ink" checked={track} onChange={(e) => setTrack(e.target.checked)} />
                  Controlar inventario
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="size-4 accent-ink" checked={effectiveBaseFraction}
                    onChange={(e) => setBaseFraction(e.target.checked)} />
                  Permite decimales (ej. 1.5 {baseUnit?.symbol ?? ''})
                </label>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Otras presentaciones de venta"
              description="Ej.: quintal, media libra, saco de 50 lb. El precio de cada presentación es independiente."
              actions={<Button size="sm" variant="secondary" disabled={!baseUnitId} icon={<Plus className="size-4" />}
                onClick={() => setPres((r) => [...r, { key: newOpId(), unit_id: '', name: '', factor: '', price: '', allows_fraction: false }])}>Agregar</Button>}
            />
            <CardBody className="space-y-3">
              {!baseUnitId && <p className="text-sm text-gray-500">Seleccione primero la unidad base.</p>}
              {baseUnitId && pres.length === 0 && <p className="text-sm text-gray-500">Solo se venderá por {baseUnit?.name.toLowerCase()}. Puede agregar presentaciones ahora o después.</p>}
              {pres.map((r, i) => {
                const f = factorFor(r)
                const unit = unitList.find((u) => u.id === r.unit_id)
                const p = parseDecimal(r.price)
                return (
                  <div key={r.key} className="rounded-lg border border-line p-3">
                    <div className="grid gap-3 sm:grid-cols-[1.6fr_1.4fr_0.9fr_0.9fr_auto] sm:items-end">
                      <SelectField label="Unidad" value={r.unit_id}
                        onChange={(e) => {
                          const u = unitList.find((x) => x.id === e.target.value)
                          updateRow(r.key, { unit_id: e.target.value, name: r.name || u?.name || '', allows_fraction: false })
                        }}>
                        <option value="">Seleccione…</option>
                        {unitList.filter((u) => u.id !== baseUnitId).map((u) => <option key={u.id} value={u.id}>{u.name} ({u.symbol})</option>)}
                      </SelectField>
                      <TextField label="Nombre" value={r.name} onChange={(e) => updateRow(r.key, { name: e.target.value })} maxLength={60} placeholder="Saco 50 lb" />
                      <TextField label={`Contiene (${baseUnit?.symbol})`} inputMode="decimal" value={f.locked ? String(f.value) : r.factor} disabled={f.locked}
                        onChange={(e) => updateRow(r.key, { factor: e.target.value })} title={f.locked ? 'Definido por la equivalencia de unidades' : undefined} />
                      <TextField label="Precio" inputMode="decimal" value={r.price} onChange={(e) => updateRow(r.key, { price: e.target.value })} placeholder="0.00" />
                      <Button variant="ghost" aria-label="Quitar presentación" icon={<Trash2 className="size-4" />} onClick={() => setPres((rows) => rows.filter((x) => x.key !== r.key))} />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
                      {f.value !== null && <span>1 {unit?.symbol ?? 'presentación'} = {formatQty(f.value, 6)} {baseUnit?.symbol}{f.locked ? ' (según equivalencia)' : ''}</span>}
                      {f.value !== null && p !== null && !Number.isNaN(p) && <span>≈ {formatMoney(pricePerBase(p, f.value), store.currency_symbol)} por {baseUnit?.symbol}</span>}
                      {unit?.allows_fraction && (
                        <label className="flex items-center gap-1.5">
                          <input type="checkbox" className="size-3.5 accent-ink" checked={r.allows_fraction} onChange={(e) => updateRow(r.key, { allows_fraction: e.target.checked })} />
                          Admite fracciones
                        </label>
                      )}
                    </div>
                    {errors[`pres${i}`] && <p className="mt-1 text-xs font-medium text-red-600">{errors[`pres${i}`]}</p>}
                  </div>
                )
              })}
            </CardBody>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Imagen" description="Opcional. Tómele una foto al producto o elija una; se achica sola para ahorrar espacio." />
            <CardBody className="space-y-3">
              <div className="grid aspect-[4/3] place-items-center overflow-hidden rounded-lg bg-mist">
                {image && preview ? <img src={preview} alt="Vista previa" className="size-full object-contain" /> : <ImageIcon className="size-10 text-gray-300" aria-hidden="true" />}
              </div>
              <input ref={imageInput} type="file" accept="image/*" className="hidden" aria-label="Elegir imagen del producto"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) setImage(f); e.target.value = '' }} />
              <div className="grid grid-cols-2 gap-2">
                <Button type="button" variant="secondary" size="sm" icon={<Camera className="size-4" />} onClick={() => setPhoto({ initial: null })}>Tomar foto</Button>
                <Button type="button" variant="secondary" size="sm" icon={<ImagePlus className="size-4" />} onClick={() => imageInput.current?.click()}>
                  {image ? 'Cambiar' : 'Elegir imagen'}
                </Button>
                {image && <Button type="button" variant="secondary" size="sm" icon={<Sparkles className="size-4" />} onClick={() => setPhoto({ initial: image })}>Mejorar / editar</Button>}
                {image && <Button type="button" variant="ghost" size="sm" icon={<Trash2 className="size-4" />} onClick={() => setImage(null)}>Quitar</Button>}
              </div>
              {photo && <PhotoDialog initial={photo.initial} onClose={() => setPhoto(null)} onDone={(f) => { setImage(f); setPhoto(null) }} />}
            </CardBody>
          </Card>
          {track && canStock && (
            <Card>
              <CardHeader title="Existencia inicial" description="Opcional. Queda registrada en el kardex como «Existencia inicial»." />
              <CardBody className="space-y-4">
                <TextField label={`Cantidad (${baseUnit?.symbol ?? 'unidad base'})`} inputMode="decimal" value={initialQty} onChange={(e) => setInitialQty(e.target.value)} error={errors.initialQty} placeholder="0" />
              </CardBody>
            </Card>
          )}
          <Card>
            <CardBody className="space-y-3">
              <Button type="submit" size="lg" className="w-full" loading={save.isPending} icon={<Save className="size-5" />}>Guardar producto</Button>
              <p className="text-xs text-gray-500">El producto, sus presentaciones y la existencia inicial se guardan juntos: si algo falla, no se guarda nada.</p>
            </CardBody>
          </Card>
        </div>
      </div>
    </form>
  )
}

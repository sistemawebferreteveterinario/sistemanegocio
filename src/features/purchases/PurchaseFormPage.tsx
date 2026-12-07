import { useDeferredValue, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { AlertTriangle, ArrowLeft, Plus, Save, Search, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field'
import { Table, TableWrap, Td, Th, Tr } from '@/components/ui/Table'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { cashKey } from '@/features/pos/shared'
import { todayIn } from '@/features/customers/shared'
import { toUserMessage } from '@/lib/errors'
import { formatMoney, formatQty } from '@/lib/format'
import { newOpId, parseDecimal } from '@/lib/numbers'
import { baseUnitCost, costFromInvoiceTotal, costText, lineError, lineTotal, purchaseTotal } from './purchaseMath'
import {
  createPurchase, fetchSuppliers, purchaseCode, searchPurchaseProducts,
  type PurchaseLine, type PurchaseProduct,
} from './purchases.service'
import { SupplierDialog } from './SuppliersPage'
import { useScanHandler } from '@/features/scanner/scanContext'
import { resolveCode } from '@/features/scanner/scanner.service'
import { beep } from '@/features/scanner/feedback'

const presOf = (l: PurchaseLine) => l.presentations.find((p) => p.id === l.presentationId) ?? l.presentations[0]!

export function PurchaseFormPage() {
  const store = useStore()
  const { can } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const qc = useQueryClient()
  const sym = store.currency_symbol
  const today = todayIn(store.timezone)
  const [opId] = useState(newOpId)
  const [supplierId, setSupplierId] = useState('')
  const [documentNumber, setDocumentNumber] = useState('')
  const [date, setDate] = useState(today)
  const [notes, setNotes] = useState('')
  const [paidFromCash, setPaidFromCash] = useState(false)
  const [lines, setLines] = useState<PurchaseLine[]>([])
  const linesRef = useRef(lines)
  useEffect(() => { linesRef.current = lines }, [lines])
  const [search, setSearch] = useState('')
  const [newSupplier, setNewSupplier] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const deferred = useDeferredValue(search)
  const suppliers = useQuery({ queryKey: ['supplier-options', store.store_id, 'active'], queryFn: () => fetchSuppliers(store.store_id, '', 'active') })
  const products = useQuery({ queryKey: ['purchase-products', store.store_id, deferred], queryFn: () => searchPurchaseProducts(store.store_id, deferred), enabled: deferred.trim().length > 0 })

  const mathLines = lines.map((l) => { const p = presOf(l); return { quantity: l.quantity, unitCost: l.unitCost, factor: p.factor, allowsFraction: p.allowsFraction } })
  const total = purchaseTotal(mathLines)
  const canCash = can({ anyOf: ['cash.operate', 'cash.manage'] })

  const add = (p: PurchaseProduct, presentationId: string) => {
    const pres = p.presentations.find((x) => x.id === presentationId)!
    const suggested = p.avgCost !== null && p.avgCost > 0 ? String(Math.round(p.avgCost * pres.factor * 100) / 100) : ''
    setLines((ls) => [...ls, { key: newOpId(), productId: p.id, productName: p.name, baseSymbol: p.baseSymbol, presentations: p.presentations, presentationId, quantity: '1', unitCost: suggested }])
    setSearch('')
  }
  const update = (key: string, patch: Partial<PurchaseLine>) => setLines((ls) => ls.map((l) => {
    if (l.key !== key) return l
    const next = { ...l, ...patch }
    // En modo «por total de la factura» el costo unitario se recalcula con cada cambio.
    if (next.mode === 'total') next.unitCost = costText(costFromInvoiceTotal(next.quantity, next.invoiceTotal ?? ''))
    return next
  }))
  /** Lector de código de barras: agrega el producto o suma 1 si ya está en la compra. */
  useScanHandler(({ code }) => {
    setSearch('')
    void (async () => {
      try {
        const m = await resolveCode(store.store_id, code)
        if (!m) { beep('error'); return toast.error(`El código ${code} no está registrado. Regístrelo en Productos y vuelva a escanear.`) }
        if (m.inactive) { beep('error'); return toast.error(`«${m.productName}» está desactivado.`) }
        const [p] = await searchPurchaseProducts(store.store_id, '', m.productId)
        if (!p) { beep('error'); return toast.error(`«${m.productName}» no lleva control de inventario; no se registra en compras.`) }
        const presId = m.presentationId ?? p.presentations.find((x) => x.isBase)?.id ?? p.presentations[0]!.id
        const pres = p.presentations.find((x) => x.id === presId)
        if (!pres) { beep('error'); return toast.error(`La presentación de «${p.name}» con este código está desactivada.`) }
        const existing = linesRef.current.find((l) => l.productId === p.id && l.presentationId === presId)
        const q = existing ? parseDecimal(existing.quantity) : null
        if (existing && q !== null && !Number.isNaN(q)) {
          update(existing.key, { quantity: String(Math.round((q + 1) * 10000) / 10000) })
          toast.success(`${p.name} (${pres.name}): ahora ${formatQty(q + 1)}`)
        } else {
          add(p, presId)
          toast.success(`Agregado: ${p.name} (${pres.name})`)
        }
        beep('ok')
      } catch (err) {
        beep('error')
        toast.error(`${toUserMessage(err)} Vuelva a escanear.`)
      }
    })()
  })
  const setMode = (l: PurchaseLine, mode: 'unit' | 'total') => {
    if (mode === 'total') {
      const t = lineTotal(mathLines[lines.indexOf(l)]!)
      update(l.key, { mode, invoiceTotal: t > 0 ? String(t) : '' })
    } else update(l.key, { mode })
  }

  const save = useSafeMutation({
    mutationFn: () => createPurchase(store.store_id, {
      clientOpId: opId, supplierId: supplierId || null, documentNumber, purchaseDate: date, notes, paidFromCash,
      items: lines.map((l) => ({ product_unit_id: l.presentationId, quantity: parseDecimal(l.quantity) as number, unit_cost: parseDecimal(l.unitCost) as number })),
    }),
    onSuccess: (r) => {
      toast.success(r.existing ? `La compra ${purchaseCode(r.purchase_number)} ya estaba registrada.` : `Compra ${purchaseCode(r.purchase_number)} registrada.`)
      void qc.invalidateQueries({ queryKey: ['purchases', store.store_id] })
      void qc.invalidateQueries({ queryKey: ['products', store.store_id] })
      void qc.invalidateQueries({ queryKey: ['pos-products', store.store_id] })
      void qc.invalidateQueries({ queryKey: cashKey(store.store_id) })
      void qc.invalidateQueries({ queryKey: ['dashboard', store.store_id] })
      navigate(`/compras/${r.purchase_id}`, { replace: true })
    },
  })

  const submit = () => {
    if (lines.length === 0) return setError('Agregue al menos un producto.')
    const bad = mathLines.findIndex((l) => lineError(l) !== null)
    if (bad >= 0) return setError(`Línea ${bad + 1}: ${lineError(mathLines[bad]!)}`)
    if (!date || date > today) return setError('La fecha no puede ser futura.')
    setError(null)
    save.mutate()
  }

  return (
    <>
      <Link to="/compras" className="mb-3 inline-flex items-center gap-1 text-sm text-gray-500 hover:text-ink"><ArrowLeft className="size-4" /> Compras</Link>
      <PageHeader title="Nueva compra" description="La mercadería entra al inventario y el costo promedio se recalcula al guardar." />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          <Card className="p-4">
            <div className="relative">
              <TextField label="Agregar producto" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nombre, código o código de barras" className="pl-9" autoFocus />
              <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-gray-400" aria-hidden="true" />
            </div>
            {deferred.trim() && (
              <div className="mt-3 max-h-72 overflow-y-auto rounded-lg border border-line">
                {products.isLoading ? <Spinner className="m-3" /> : products.error ? <Alert tone="error" className="m-3">{toUserMessage(products.error)}</Alert> : !products.data?.length ? (
                  <p className="p-3 text-sm text-gray-500">Sin coincidencias entre productos con control de inventario.</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {products.data.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                        <span className="min-w-0 text-sm">
                          <span className="font-medium">{p.name}</span>
                          <span className="block text-xs text-gray-500">{p.sku} · existencia {formatQty(p.stock)} {p.baseSymbol}{p.avgCost !== null ? ` · costo prom. ${formatMoney(p.avgCost, sym)}/${p.baseSymbol}` : ''}</span>
                        </span>
                        <span className="flex flex-wrap gap-1">
                          {p.presentations.map((pr) => (
                            <Button key={pr.id} size="sm" variant="secondary" icon={<Plus className="size-3.5" />} onClick={() => add(p, pr.id)}>{pr.name}</Button>
                          ))}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </Card>
          <Card>
            {lines.length === 0 ? (
              <p className="p-6 text-center text-sm text-gray-500">Busque y agregue los productos de la factura del proveedor.</p>
            ) : (
              <TableWrap>
                <Table>
                  <thead><tr><Th>Producto</Th><Th>Presentación</Th><Th className="text-right">Cantidad</Th><Th className="text-right">Costo</Th><Th className="text-right">Importe</Th><Th /></tr></thead>
                  <tbody>
                    {lines.map((l, i) => {
                      const p = presOf(l)
                      const err = lineError(mathLines[i]!)
                      const base = baseUnitCost(mathLines[i]!)
                      const byTotal = l.mode === 'total'
                      const sol = byTotal ? costFromInvoiceTotal(l.quantity, l.invoiceTotal ?? '') : null
                      return (
                        <Tr key={l.key}>
                          <Td>
                            <span className="font-medium">{l.productName}</span>
                            {err && (l.quantity || l.unitCost) && <span className="flex items-center gap-1 text-xs text-red-600"><AlertTriangle className="size-3" />{err}</span>}
                          </Td>
                          <Td>
                            <select aria-label="Presentación" value={l.presentationId} onChange={(e) => update(l.key, { presentationId: e.target.value })} className="h-9 rounded-md border border-line bg-white px-2 text-sm">
                              {l.presentations.map((x) => <option key={x.id} value={x.id}>{x.name}{x.factor !== 1 ? ` (${formatQty(x.factor)} ${l.baseSymbol})` : ''}</option>)}
                            </select>
                          </Td>
                          <Td className="text-right">
                            <input aria-label="Cantidad" inputMode="decimal" value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} className="h-9 w-24 rounded-md border border-line px-2 text-right tabular" />
                            {p.factor !== 1 && <span className="block text-xs text-gray-500">{formatQty((parseDecimal(l.quantity) ?? 0) * p.factor)} {l.baseSymbol}</span>}
                          </Td>
                          <Td className="text-right">
                            <select aria-label="Cómo escribir el costo" value={byTotal ? 'total' : 'unit'} onChange={(e) => setMode(l, e.target.value === 'total' ? 'total' : 'unit')}
                              className="mb-1 ml-auto block h-7 rounded-md border border-line bg-white px-1 text-xs">
                              <option value="unit">Por costo unitario</option>
                              <option value="total">Por total de la factura</option>
                            </select>
                            {byTotal ? (
                              <>
                                <input aria-label="Total de la línea en la factura" inputMode="decimal" value={l.invoiceTotal ?? ''} placeholder="Total" onChange={(e) => update(l.key, { invoiceTotal: e.target.value })} className="block h-9 w-28 ml-auto rounded-md border border-line px-2 text-right tabular" />
                                {sol && <span className="block text-xs text-gray-600">Costo c/{p.name.toLowerCase()}: <b className="tabular">{sym} {formatQty(sol.value, 4)}</b></span>}
                                {sol && !sol.exact && <span className="block text-xs font-medium text-amber-700">No da exacto; lo más cercano es {formatMoney(sol.total, sym)}.</span>}
                              </>
                            ) : (
                              <input aria-label="Costo unitario" inputMode="decimal" value={l.unitCost} placeholder="0.00" onChange={(e) => update(l.key, { unitCost: e.target.value })} className="block h-9 w-28 ml-auto rounded-md border border-line px-2 text-right tabular" />
                            )}
                            {p.factor !== 1 && base !== null && <span className="block text-xs text-gray-500">{formatMoney(base, sym)}/{l.baseSymbol}</span>}
                          </Td>
                          <Td className="whitespace-nowrap text-right font-medium tabular">{formatMoney(lineTotal(mathLines[i]!), sym)}</Td>
                          <Td className="text-right">
                            <Button size="sm" variant="ghost" aria-label={`Quitar ${l.productName}`} icon={<Trash2 className="size-4" />} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} />
                          </Td>
                        </Tr>
                      )
                    })}
                  </tbody>
                </Table>
              </TableWrap>
            )}
          </Card>
        </div>
        <Card className="h-fit space-y-4 p-4 lg:sticky lg:top-20">
          {(error || save.error) && (
            <Alert tone="error">
              {error ?? toUserMessage(save.error)}
              {!error && /conexión|internet/i.test(toUserMessage(save.error)) && <span className="mt-1 block font-medium">Cuando vuelva el internet presione otra vez «Guardar compra». Si ya alcanzó a guardarse, no se registra dos veces.</span>}
            </Alert>
          )}
          <div>
            <SelectField label="Proveedor" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
              <option value="">Sin proveedor</option>
              {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </SelectField>
            {can('suppliers.manage') && <button type="button" className="mt-1 text-xs font-medium underline" onClick={() => setNewSupplier(true)}>Registrar proveedor nuevo</button>}
          </div>
          <TextField label="N.º de factura del proveedor" value={documentNumber} onChange={(e) => setDocumentNumber(e.target.value)} maxLength={60} />
          <TextField label="Fecha de compra" type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} />
          <TextAreaField label="Notas" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
          {canCash && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-ink" checked={paidFromCash} onChange={(e) => setPaidFromCash(e.target.checked)} />
              Pagada con el efectivo de mi caja (se registra como egreso)
            </label>
          )}
          <div className="flex items-end justify-between border-t border-line pt-3">
            <span className="font-semibold">Total</span>
            <span className="text-2xl font-bold tabular">{formatMoney(total, sym)}</span>
          </div>
          <Button size="lg" className="w-full" onClick={submit} loading={save.isPending} disabled={lines.length === 0} icon={<Save className="size-4" />}>Guardar compra</Button>
        </Card>
      </div>
      {newSupplier && <SupplierDialog storeId={store.store_id} supplier={null} onClose={() => setNewSupplier(false)} onSaved={(id) => setSupplierId(id)} />}
    </>
  )
}

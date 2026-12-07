import { useDeferredValue, useMemo, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, CalendarClock, Lock, Minus, PackagePlus, Plus, Search, ShieldCheck, Trash2, Undo2 } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { TextAreaField, TextField } from '@/components/ui/Field'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney, formatQty } from '@/lib/format'
import { newOpId, parseDecimal } from '@/lib/numbers'
import { cn } from '@/lib/cn'
import { CustomerPicker } from '@/features/pos/CustomerPicker'
import { PaymentDialog, type CheckoutData } from '@/features/pos/PaymentDialog'
import { cashKey } from '@/features/pos/shared'
import { round2, round4, type PayMode } from '@/features/pos/cart'
import { fetchMyCashSession, fetchPosCustomer, searchPosProducts, type PosCustomer, type PosProduct } from '@/features/pos/pos.service'
import { editSale, fetchSale, fetchUnitFlags, PAYMENT_LABEL, type SaleDetail } from './sales.service'
import {
  EDIT_WINDOW_DAYS, editLineTotal, editTotal, hasChanges, isoToLocalInput, keptDiscount, lineProblem, localInputToIso, toRpcItems, withinEditWindow,
  type EditLine,
} from './editSale'

/** Carga la venta y lo necesario; el editor recibe todo listo (sin efectos). */
export function EditSalePage() {
  const { id = '' } = useParams()
  const store = useStore()
  const { can } = useAuth()
  const sale = useQuery({ queryKey: ['sale', id], queryFn: () => fetchSale(id), enabled: !!id })
  const s = sale.data
  const extra = useQuery({
    queryKey: ['sale-edit-extra', id],
    enabled: !!s,
    queryFn: async () => {
      const [flags, customer] = await Promise.all([
        fetchUnitFlags([...new Set(s!.items.map((i) => i.product_unit_id))]),
        s!.customer_id ? fetchPosCustomer(store.store_id, s!.customer_id) : Promise.resolve(null),
      ])
      return { flags, customer }
    },
    staleTime: 0,
  })

  if (!can('sales.edit')) return <Navigate to={`/ventas/${id}`} replace />
  if (sale.isLoading || (s && extra.isLoading)) return <Spinner />
  if (sale.error || !s) return <Alert tone="error">{toUserMessage(sale.error)}</Alert>
  if (extra.error || !extra.data) return <Alert tone="error">{toUserMessage(extra.error)}</Alert>

  const back = <Link to={`/ventas/${s.id}`} className="mb-3 inline-flex items-center gap-1 text-sm text-gray-500 hover:text-ink"><ArrowLeft className="size-4" /> Venta {s.invoice_code}</Link>
  const block = s.status !== 'completed'
    ? (s.replaced_by_sale_id
      ? { title: 'Esta venta ya fue editada', text: `La versión vigente es ${s.replaced_by_invoice}. Edite esa.`, to: `/ventas/${s.replaced_by_sale_id}` }
      : { title: 'Venta anulada', text: 'Una venta anulada no se puede editar.' })
    : !withinEditWindow(s.created_at)
      ? { title: 'Venta muy antigua', text: `Solo se pueden editar ventas de los últimos ${EDIT_WINDOW_DAYS} días. Para corregirla, anúlela y registre una nueva.` }
      : s.paid_on_credit > 0
        ? { title: 'Esta venta al crédito ya tiene abonos', text: `El cliente abonó ${formatMoney(s.paid_on_credit, store.currency_symbol)}. Anule esos abonos desde la ficha del cliente y luego edite la venta.` }
        : null
  if (block) {
    return (
      <>
        {back}
        <Alert tone="warning" title={block.title}>
          {block.text}
          {block.to && <Link to={block.to} className="mt-2 block font-medium underline">Ir a la versión vigente</Link>}
        </Alert>
      </>
    )
  }
  return <>{back}<SaleEditor key={s.id} sale={s} flags={extra.data.flags} originalCustomer={extra.data.customer} /></>
}

function initialLines(s: SaleDetail, flags: Map<string, boolean>): EditLine[] {
  return s.items.map((i) => ({
    key: i.id,
    sourceItemId: i.id,
    productUnitId: i.product_unit_id,
    productName: i.product_name,
    sku: i.product_sku ?? '',
    unitName: i.unit_name,
    price: Number(i.unit_price),
    quantity: Number(i.quantity),
    allowsFraction: flags.get(i.product_unit_id) ?? true,
    origQuantity: Number(i.quantity),
    origDiscount: Number(i.discount_amount),
  }))
}

/** Forma de pago de la venta original, para proponerla al cobrar. */
function originalMode(s: SaleDetail): PayMode {
  if (Number(s.credit_amount) > 0) return 'credit'
  const methods = new Set(s.payments.map((p) => p.method))
  if (methods.size > 1) return 'mixed'
  const only = [...methods][0]
  return only === 'card' || only === 'transfer' ? only : 'cash'
}

function SaleEditor({ sale: s, flags, originalCustomer }: { sale: SaleDetail; flags: Map<string, boolean>; originalCustomer: PosCustomer | null }) {
  const store = useStore()
  const { can } = useAuth()
  const toast = useToast()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const sym = store.currency_symbol
  const fm = (n: number) => formatMoney(n, sym)

  const [lines, setLines] = useState<EditLine[]>(() => initialLines(s, flags))
  const [qtyText, setQtyText] = useState<Record<string, string>>({})
  const [customer, setCustomer] = useState<PosCustomer | null>(originalCustomer)
  const originalDate = useMemo(() => isoToLocalInput(s.created_at, store.timezone), [s.created_at, store.timezone])
  const [date, setDate] = useState(originalDate)
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const [paying, setPaying] = useState(false)
  // Un identificador por intento de edición: un doble clic o un reintento no duplica la venta.
  const [opId] = useState(newOpId)
  const [search, setSearch] = useState('')
  const deferred = useDeferredValue(search.trim())

  const cash = useQuery({ queryKey: cashKey(store.store_id), queryFn: () => fetchMyCashSession(store.store_id) })
  const products = useQuery({
    queryKey: ['pos-products', store.store_id, deferred],
    queryFn: () => searchPosProducts(store.store_id, deferred),
    enabled: deferred.length >= 2,
  })

  const canDate = can('sales.edit_date')
  const total = editTotal(lines)
  const prevTotal = Number(s.total)
  const diff = round2(total - prevTotal)
  const dateChanged = date !== originalDate
  const customerChanged = (customer?.id ?? null) !== (s.customer_id ?? null)
  const changed = hasChanges(lines, s.items.length, dateChanged || customerChanged)
  const problems = new Map(lines.map((l) => [l.key, lineProblem(l)] as const).filter(([, p]) => p))
  const dateIso = dateChanged ? localInputToIso(date, store.timezone) : null
  const [{ minDate, maxDate }] = useState(() => dateBounds(store.timezone))

  const reasonError = reason.trim().length < 3 ? 'Escriba por qué se cambia la venta' : null
  const dateError = dateChanged && (!dateIso || date > maxDate || date < minDate) ? `Elija una fecha de los últimos ${EDIT_WINDOW_DAYS} días, no futura.` : null
  const formError = lines.length === 0 ? 'La venta debe tener al menos un producto.'
    : problems.size > 0 ? 'Revise las cantidades marcadas en rojo.'
      : !changed ? 'Aún no ha cambiado nada.'
        : reasonError ?? dateError

  const setQty = (key: string, q: number) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, quantity: Math.max(0, round4(q)) } : l)))
  const step = (l: EditLine, d: number) => {
    setQtyText((t) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== l.key)))
    setQty(l.key, Math.max(l.allowsFraction ? 0.01 : 1, round2(l.quantity + d)))
  }
  const typeQty = (l: EditLine, text: string) => {
    setQtyText((t) => ({ ...t, [l.key]: text }))
    const n = parseDecimal(text)
    setQty(l.key, n === null || Number.isNaN(n) ? 0 : n)
  }
  const remove = (key: string) => setLines((ls) => ls.filter((l) => l.key !== key))
  const restore = () => { setLines(initialLines(s, flags)); setQtyText({}) }
  const add = (p: PosProduct, presentationId: string) => {
    const pr = p.presentations.find((x) => x.id === presentationId) ?? p.presentations[0]!
    setLines((ls) => {
      // Si ya agregó ese producto nuevo en la misma presentación, solo sube la cantidad.
      const same = ls.find((l) => !l.sourceItemId && l.productUnitId === pr.id)
      if (same) return ls.map((l) => (l === same ? { ...l, quantity: l.quantity + 1 } : l))
      return [...ls, {
        key: `new-${pr.id}-${Date.now()}`, sourceItemId: null, productUnitId: pr.id, productName: p.name, sku: p.sku, unitName: pr.name,
        price: pr.price, quantity: 1, allowsFraction: pr.allowsFraction, origQuantity: 0, origDiscount: 0,
      }]
    })
    setSearch('')
  }

  const oldCash = s.payments.filter((p) => p.method === 'cash').reduce((t, p) => t + Number(p.amount), 0)

  const save = useSafeMutation({
    mutationFn: (d: CheckoutData) => editSale(store.store_id, s.id, {
      clientOpId: opId,
      reason: reason.trim(),
      items: toRpcItems(lines),
      payments: d.payments,
      customerId: customer?.id ?? null,
      saleDate: dateIso,
      dueDate: d.dueDate,
      notes: d.notes.trim() ? d.notes.trim() : null,
      creditOverride: d.creditOverride,
    }),
    onSuccess: (r, d) => {
      const newCash = d.payments.filter((p) => p.method === 'cash').reduce((t, p) => t + p.amount, 0)
      const cashDiff = round2(newCash - oldCash)
      toast.success(`Venta corregida: ahora es la ${r.invoice_code}.${cashDiff > 0 ? ` Cobre ${fm(cashDiff)} más en efectivo.` : cashDiff < 0 ? ` Devuelva ${fm(-cashDiff)} en efectivo.` : ''}`)
      for (const key of [['sale'], ['sales', store.store_id], cashKey(store.store_id), ['products', store.store_id], ['pos-products', store.store_id],
        ['banks', store.store_id], ['customers', store.store_id], ['customer-detail'], ['cash-movements'], ['cash-session'], ['dashboard'], ['reports']]) {
        void qc.invalidateQueries({ queryKey: key })
      }
      navigate(`/ventas/${r.sale_id}`, { replace: true })
    },
  })

  const next = () => {
    setTried(true)
    if (formError) return
    setPaying(true)
  }

  return (
    <>
      <PageHeader
        title={`Editar venta ${s.invoice_code}`}
        description="Agregue o quite productos, cambie cantidades, cliente o fecha. Al guardar, la venta corregida recibe un número nuevo y la original queda en el historial."
      />
      {cash.data === null && (
        <Alert tone="warning" title="Su caja está cerrada" className="mb-4">
          Para editar ventas con efectivo necesita su caja abierta (ahí se registra la diferencia). <Link to="/pos" className="font-medium underline">Abrir caja</Link>
        </Alert>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          <CardHeader title="Productos" description="Los productos que ya estaban conservan su precio original."
            actions={<Button size="sm" variant="ghost" icon={<Undo2 className="size-4" />} onClick={restore}>Deshacer cambios</Button>} />
          <div className="relative px-4 pb-3 sm:px-5">
            <TextField label="Agregar producto" className="pr-9" placeholder="Escriba nombre o código…" value={search}
              onChange={(e) => setSearch(e.target.value)} data-testid="edit-search" />
            <Search className="pointer-events-none absolute bottom-6 right-7 size-4 text-gray-400 sm:right-8" aria-hidden="true" />
            {deferred.length >= 2 && (
              <div className="absolute inset-x-4 top-full z-20 -mt-1 max-h-80 overflow-auto rounded-xl border border-line bg-white shadow-lg sm:inset-x-5" data-testid="edit-results">
                {products.isLoading ? <div className="p-4"><Spinner /></div>
                  : products.error ? <p className="p-4 text-sm text-red-600">{toUserMessage(products.error)}</p>
                    : (products.data?.length ?? 0) === 0 ? <p className="p-4 text-sm text-gray-500">Sin resultados.</p>
                      : (
                        <ul className="divide-y divide-line">
                          {products.data!.map((p) => (
                            <li key={p.id} className="px-3 py-2.5">
                              <p className="font-medium">{p.name} <span className="text-xs font-normal text-gray-500">{p.sku}</span></p>
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {p.presentations.map((pr) => (
                                  <button key={pr.id} type="button" onClick={() => add(p, pr.id)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1 text-sm hover:border-ink hover:bg-brand-soft">
                                    <PackagePlus className="size-3.5" aria-hidden="true" /> {pr.name} · {fm(pr.price)}
                                  </button>
                                ))}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
              </div>
            )}
          </div>
          {lines.length === 0 ? (
            <p className="px-5 pb-6 text-sm text-gray-500">La venta quedó sin productos. Agregue al menos uno o pulse «Deshacer cambios».</p>
          ) : (
            <ul className="divide-y divide-line border-t border-line" data-testid="edit-lines">
              {lines.map((l) => {
                const problem = problems.get(l.key)
                const disc = keptDiscount(l)
                const changedQty = l.sourceItemId && l.quantity !== l.origQuantity
                return (
                  <li key={l.key} className={cn('flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5', !l.sourceItemId && 'bg-emerald-50/50')}>
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="font-medium">{l.productName}</p>
                      <p className="text-xs text-gray-500">
                        {l.unitName} · {fm(l.price)}{disc > 0 && ` · desc. ${fm(disc)}`}
                        {!l.sourceItemId && <Badge tone="success" className="ml-1.5">Nuevo</Badge>}
                        {changedQty && <span className="ml-1.5 text-amber-700">antes {formatQty(l.origQuantity)}</span>}
                      </p>
                      {problem && <p className="mt-0.5 text-xs text-red-600">{problem}</p>}
                    </div>
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => step(l, -1)} disabled={l.quantity <= 1} aria-label={`Quitar uno de ${l.productName}`}
                        className="grid size-9 place-items-center rounded-lg border border-line hover:bg-mist disabled:opacity-40"><Minus className="size-4" /></button>
                      <input inputMode="decimal" aria-label={`Cantidad de ${l.productName}`} value={qtyText[l.key] ?? formatQty(l.quantity).replace(/,/g, '')}
                        onChange={(e) => typeQty(l, e.target.value)}
                        className={cn('h-9 w-16 rounded-lg border text-center tabular', problem ? 'border-red-400' : 'border-line')} />
                      <button type="button" onClick={() => step(l, 1)} aria-label={`Agregar uno de ${l.productName}`}
                        className="grid size-9 place-items-center rounded-lg border border-line hover:bg-mist"><Plus className="size-4" /></button>
                    </div>
                    <p className="w-24 text-right font-semibold tabular">{fm(editLineTotal(l))}</p>
                    <button type="button" onClick={() => remove(l.key)} aria-label={`Quitar ${l.productName}`}
                      className="grid size-9 place-items-center rounded-lg text-red-600 hover:bg-red-50"><Trash2 className="size-4" /></button>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        <div className="space-y-4">
          <Card className="space-y-4 p-4">
            <div>
              <p className="mb-1.5 text-sm font-medium">Cliente</p>
              <CustomerPicker storeId={store.store_id} currency={sym} value={customer} onChange={setCustomer} />
              {!can('customers.view') && <p className="text-sm text-gray-600">{s.customer_name ?? 'Consumidor final'}</p>}
            </div>
            {canDate ? (
              <TextField label="Fecha y hora de la venta" type="datetime-local" value={date} min={minDate} max={maxDate}
                onChange={(e) => setDate(e.target.value || originalDate)} error={tried ? dateError ?? undefined : undefined}
                hint={dateChanged ? `Antes: ${formatDateTime(s.created_at, store.timezone)}` : 'Solo cámbiela si se registró con otra fecha.'} />
            ) : (
              <p className="flex items-center gap-2 text-sm text-gray-600"><CalendarClock className="size-4" /> {formatDateTime(s.created_at, store.timezone)}
                <span className="inline-flex items-center gap-1 text-xs text-gray-400"><Lock className="size-3" /> sin permiso para cambiarla</span></p>
            )}
            <TextAreaField label="¿Por qué se corrige?" required value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)}
              placeholder="Ej.: el cliente devolvió un saco / se cobró de más" error={tried ? reasonError ?? undefined : undefined} data-testid="edit-reason" />
          </Card>

          <Card className="space-y-2 p-4 text-sm" data-testid="edit-summary">
            <Row label="Total antes">{fm(prevTotal)}</Row>
            <Row label="Total ahora" strong>{fm(total)}</Row>
            <div className={cn('flex justify-between rounded-lg px-3 py-2 font-semibold',
              diff > 0 ? 'bg-amber-50 text-amber-800' : diff < 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-mist text-graphite')}>
              <span>{diff > 0 ? 'El cliente debe pagar más' : diff < 0 ? 'Hay que devolverle' : 'Sin diferencia'}</span>
              <span className="tabular">{fm(Math.abs(diff))}</span>
            </div>
            {tried && formError && <Alert tone="error">{formError}</Alert>}
            <Button size="lg" className="w-full" icon={<ArrowRight className="size-5" />} onClick={next} data-testid="edit-continue">
              Continuar: ¿cómo queda pagada?
            </Button>
            <p className="flex items-start gap-1.5 pt-1 text-xs text-gray-500">
              <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              Queda registrado quién la corrigió, cuándo y por qué. Inventario, caja, bancos y crédito se ajustan solos.
            </p>
          </Card>
        </div>
      </div>

      {paying && (
        <PaymentDialog
          storeId={store.store_id} total={total} currency={sym} customer={customer} onCustomerChange={setCustomer}
          busy={save.isPending} error={save.error} onConfirm={(d) => save.mutate(d)} onClose={() => { setPaying(false); save.reset() }}
          title="¿Cómo queda pagada la venta?" totalLabel="Nuevo total de la venta" confirmLabel="Guardar venta corregida"
          hideCashReceived initialMode={originalMode(s)}
          intro={(
            <Alert tone="info" title="Indique el pago de la venta completa">
              Antes: {s.payments.length === 0 ? 'nada pagado' : s.payments.map((p) => `${PAYMENT_LABEL[p.method] ?? p.method} ${fm(Number(p.amount))}`).join(' + ')}
              {Number(s.credit_amount) > 0 && ` + crédito ${fm(Number(s.credit_amount))}`}.
              {' '}El sistema devuelve lo anterior y registra lo nuevo: en la caja solo queda la diferencia.
            </Alert>
          )}
        />
      )}
    </>
  )
}

/** Rango permitido para la fecha (igual que el servidor): últimos 30 días, nunca futura. */
function dateBounds(timeZone: string) {
  const now = Date.now()
  return {
    minDate: isoToLocalInput(new Date(now - (EDIT_WINDOW_DAYS - 1) * 86_400_000).toISOString(), timeZone),
    maxDate: isoToLocalInput(new Date(now).toISOString(), timeZone),
  }
}

function Row({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return <div className={`flex justify-between gap-3 ${strong ? 'text-base font-semibold' : ''}`}><span className="text-gray-600">{label}</span><span className="whitespace-nowrap text-right tabular">{children}</span></div>
}

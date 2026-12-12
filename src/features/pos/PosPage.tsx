import { useDeferredValue, useEffect, useRef, useState, type FormEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { AlertTriangle, Barcode, Coins, CheckCircle2, PackagePlus, ScanLine, XCircle, LockKeyhole, Minus, Pencil, Plus, Printer, Ruler, Search, ShoppingCart, Trash2, Unlock, Wallet } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { Dialog } from '@/components/ui/Dialog'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney, formatQty } from '@/lib/format'
import { isValidAmount, newOpId, parseDecimal } from '@/lib/numbers'
import { cn } from '@/lib/cn'
import { cartTotals, lineBaseQty, lineNet, presentationOf, round2, validateLines, type CartLine } from './cart'
import { amountShortcut, isPoundSymbol, poundsAndOunces, solveForAmount } from '@/lib/amountMath'
import { CloseCashDialog, OpenCashDialog } from './CashDialogs'
import { cashKey, openTicket, posCartKey } from './shared'
import { useScanHandler, type ScanEvent } from '@/features/scanner/scanContext'
import { setPresentationPrice } from '@/features/catalog/catalog.service'
import { useProductThumbs } from '@/features/catalog/hooks'
import { ProductThumb } from '@/features/catalog/ProductThumb'
import { beep } from '@/features/scanner/feedback'
import { parseMultiplier } from '@/lib/scanner'
import { CustomerPicker } from './CustomerPicker'
import { getAutoPrint, setAutoPrint } from './autoPrint'
import { directPrintReady, openCashDrawer } from '@/desktop/directPrint'
import { canPrintDialog, printVerb } from '@/desktop/platform'
import { OfflinePosBanner } from '@/desktop/OfflinePosBanner'
import { PaymentDialog, type CheckoutData } from './PaymentDialog'
import { UnitConverterDialog } from '@/features/tools/UnitConverter'
import {
  createSale, errorHint, fetchMyCashSession, fetchSalesSettings, findByCode, lookupCode, searchPosProducts, type CodeLookup,
  type CashSummary, type PosCustomer, type PosProduct, type SaleResult,
  cashOpenStatusKey, fetchCashOpenStatus, canCloseCash,
} from './pos.service'

/** Resultado de la última lectura del lector, para mostrarlo grande en pantalla. */
type ScanStatus =
  | { kind: 'loading'; code: string }
  | { kind: 'ok' | 'warn'; code: string; name: string; presentation: string; price: number; added: number; inCart: number; note?: string }
  | { kind: 'missing' | 'error'; code: string; message: string; paying?: boolean }

const SCAN_CACHE_MS = 60_000

interface CartState { lines: CartLine[]; customer: PosCustomer | null; walkIn: string; globalDiscount: string; opId: string }
const emptyCart = (): CartState => ({ lines: [], customer: null, walkIn: '', globalDiscount: '', opId: newOpId() })
const storageKey = posCartKey

function loadCart(storeId: string): CartState {
  try {
    const raw = sessionStorage.getItem(storageKey(storeId))
    if (raw) return { ...emptyCart(), ...(JSON.parse(raw) as CartState) }
  } catch { /* carrito dañado: se ignora */ }
  return emptyCart()
}

export function PosPage() {
  const store = useStore()
  const { can } = useAuth()
  const toast = useToast()
  const qc = useQueryClient()
  const sym = store.currency_symbol
  const settings = useQuery({ queryKey: ['sales-settings', store.store_id], queryFn: () => fetchSalesSettings(store.store_id), staleTime: 5 * 60_000 })
  const cash = useQuery({ queryKey: cashKey(store.store_id), queryFn: () => fetchMyCashSession(store.store_id) })
  const canOperateCash = can({ anyOf: ['cash.operate', 'cash.manage'] })
  const openStatus = useQuery({ queryKey: cashOpenStatusKey(store.store_id), queryFn: () => fetchCashOpenStatus(store.store_id),
    enabled: canOperateCash && cash.isSuccess && cash.data === null })
  const adminOpens = cash.isSuccess && cash.data === null && openStatus.data?.can_open === false
  const [cart, setCart] = useState<CartState>(() => loadCart(store.store_id))
  const [search, setSearch] = useState('')
  const deferred = useDeferredValue(search)
  const products = useQuery({ queryKey: ['pos-products', store.store_id, deferred], queryFn: () => searchPosProducts(store.store_id, deferred) })
  const thumbs = useProductThumbs(products.data?.map((p) => p.imagePath) ?? [])
  const [paying, setPaying] = useState(false)
  const [done, setDone] = useState<(SaleResult & { expectedTotal: number; printed?: boolean }) | null>(null)
  const [cashDialog, setCashDialog] = useState<'open' | 'close' | null>(null)
  const [converter, setConverter] = useState(false)
  // La caja que se está cerrando: el resultado se sigue viendo aunque la caja ya no esté abierta.
  const [closing, setClosing] = useState<CashSummary | null>(null)
  const [amountFor, setAmountFor] = useState<{ key: string; seed: string } | null>(null)
  const [priceFor, setPriceFor] = useState<{ productName: string; presentationId: string; name: string; price: number } | null>(null)
  /** Cambio manual de una línea: cierra «vender por monto» para que no quede un monto viejo en pantalla. */
  const editLine = (key: string, f: (l: CartLine) => CartLine) => {
    setAmountFor((a) => (a?.key === key ? null : a))
    setLines((ls) => ls.map((x) => (x.key === key ? f(x) : x)))
  }
  const searchRef = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()
  const [scan, setScan] = useState<ScanStatus | null>(null)
  const [flash, setFlash] = useState<{ id: string; n: number } | null>(null)
  /** Códigos ya leídos: volver a escanear el mismo producto es instantáneo. */
  const scanCache = useRef(new Map<string, { r: Extract<CodeLookup, { status: 'found' }>; at: number }>())
  const scanSeq = useRef(0)
  const cartRef = useRef(cart)
  useEffect(() => { cartRef.current = cart }, [cart])

  useEffect(() => { sessionStorage.setItem(storageKey(store.store_id), JSON.stringify(cart)) }, [cart, store.store_id])

  const allowNegative = settings.data?.allow_negative_stock ?? false
  const gd = parseDecimal(cart.globalDiscount)
  const totals = cartTotals(cart.lines, gd && !Number.isNaN(gd) ? gd : 0)
  const issues = validateLines(cart.lines, allowNegative)
  const issueFor = (key: string) => issues.find((i) => i.key === key)?.message
  const maxPct = Number(settings.data?.max_discount_percent ?? 0)
  const overDiscount = totals.discountPercent > maxPct && !can('sales.discount_override')
  const needsCash = settings.data?.require_open_cash_for_sales ?? true
  const blockedByCash = needsCash && cash.isSuccess && cash.data === null

  const setLines = (fn: (lines: CartLine[]) => CartLine[]) => setCart((c) => ({ ...c, lines: fn(c.lines) }))

  const addProduct = (p: PosProduct, presentationId: string, qty = 1) => {
    setLines((lines) => {
      const existing = lines.find((l) => l.productId === p.id && l.presentationId === presentationId)
      if (existing) return lines.map((l) => (l === existing ? { ...l, quantity: round2(l.quantity + qty), stock: p.stock } : l))
      return [...lines, {
        key: newOpId(), productId: p.id, productName: p.name, sku: p.sku, baseSymbol: p.baseSymbol, trackInventory: p.trackInventory,
        stock: p.stock, presentations: p.presentations, presentationId, quantity: qty, discount: 0,
      }]
    })
  }

  /** Lectura del lector de código de barras: busca y agrega al carrito. */
  const onScan = async ({ code, field, before }: ScanEvent) => {
    if (paying) {
      beep('error')
      setScan({ kind: 'error', code, paying: true, message: `Código ${code}: está cobrando. Termine o cancele el cobro («Volver») y luego escanee.` })
      return
    }
    if (done) setDone(null)
    const mult = field === searchRef.current ? parseMultiplier(before) : null
    if (field === searchRef.current) setSearch('')
    const qty = mult ?? 1
    const seq = ++scanSeq.current
    const show = (st: ScanStatus) => { if (seq === scanSeq.current) setScan(st) }
    show({ kind: 'loading', code })
    try {
      const cached = scanCache.current.get(code)
      let r: CodeLookup
      if (cached && Date.now() - cached.at < SCAN_CACHE_MS) r = cached.r
      else {
        r = await lookupCode(store.store_id, code)
        if (r.status === 'found') scanCache.current.set(code, { r, at: Date.now() })
      }
      if (r.status === 'missing') {
        beep('error')
        return show({ kind: 'missing', code, message: 'Este código no está registrado en ningún producto.' })
      }
      if (r.status === 'inactive') {
        beep('error')
        return show({ kind: 'error', code, message: `«${r.match.productName}» está desactivado y no se puede vender.` })
      }
      const { product, presentationId } = r
      const pres = product.presentations.find((x) => x.id === presentationId)!
      if (!Number.isInteger(qty) && !pres.allowsFraction) {
        beep('error')
        return show({ kind: 'error', code, message: `${product.name} (${pres.name}) solo se vende en cantidades enteras.` })
      }
      if (product.trackInventory && product.stock <= 0 && !allowNegative) {
        beep('error')
        return show({ kind: 'error', code, message: `${product.name} no tiene existencia. No se agregó.` })
      }
      const current = cartRef.current.lines.find((l) => l.productId === product.id && l.presentationId === presentationId)?.quantity ?? 0
      const inCart = round2(current + qty)
      addProduct(product, presentationId, qty)
      const needed = round2(inCart * pres.factor)
      const short = product.trackInventory && !allowNegative && needed > product.stock
      beep(short ? 'warn' : 'ok')
      setFlash((f) => ({ id: `${product.id}:${presentationId}`, n: (f?.n ?? 0) + 1 }))
      show({
        kind: short ? 'warn' : 'ok', code, name: product.name, presentation: pres.name, price: pres.price, added: qty, inCart,
        ...(short ? { note: `Solo hay ${formatQty(product.stock)} ${product.baseSymbol} en existencia.` } : {}),
      })
    } catch (err) {
      beep('error')
      show({ kind: 'error', code, message: `${toUserMessage(err)} Vuelva a escanear.` })
    }
  }
  useScanHandler((e) => { void onScan(e); return true })

  // «Ir a vender» desde la ficha rápida de un código leído: entra ya en el carrito.
  const location = useLocation()
  const pendingCode = (location.state as { scanCode?: unknown } | null)?.scanCode
  const pendingDone = useRef(false)
  useEffect(() => {
    if (typeof pendingCode !== 'string' || pendingDone.current || !settings.data) return
    pendingDone.current = true
    navigate(location.pathname + location.search, { replace: true, state: null })
    void onScan({ code: pendingCode, field: null, before: '' })
  })

  // La línea recién escaneada se resalta y se hace visible en el carrito.
  useEffect(() => {
    if (!flash) return
    // En computadora el carrito tiene su propia barra de desplazamiento; en el
    // teléfono no se mueve la página para que el aviso junto al buscador siga a la vista.
    if (window.matchMedia('(min-width: 1024px)').matches) document.querySelector(`[data-line="${flash.id}"]`)?.scrollIntoView({ block: 'nearest' })
    const t = setTimeout(() => setFlash(null), 1600)
    return () => clearTimeout(t)
  }, [flash])

  const onSearchSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const code = search.trim()
    if (!code) return
    try {
      const hit = await findByCode(store.store_id, code)
      if (hit) {
        addProduct(hit.product, hit.presentationId)
        setSearch('')
        return
      }
      const only = products.data?.length === 1 ? products.data[0] : undefined
      const base = only?.presentations.find((x) => x.isBase) ?? only?.presentations[0]
      if (only && base) { addProduct(only, base.id); setSearch('') }
    } catch (err) {
      toast.error(toUserMessage(err))
    }
  }

  const [autoPrint, setAutoPrintState] = useState(getAutoPrint)
  const toggleAutoPrint = (on: boolean) => { setAutoPrint(on); setAutoPrintState(on) }

  const sale = useSafeMutation({
    mutationFn: (d: CheckoutData) => createSale(store.store_id, {
      clientOpId: cart.opId, lines: cart.lines, customerId: cart.customer?.id ?? null, customerLabel: cart.customer ? null : cart.walkIn || null,
      globalDiscount: totals.globalDiscount, ...d,
    }),
    onSuccess: (r, d) => {
      setPaying(false)
      const printed = getAutoPrint()
      // Gaveta de dinero (si está conectada a la impresora de tickets): se abre al cobrar en efectivo.
      const cash = !r.existing && d.payments.some((p) => p.method === 'cash' && p.amount > 0)
      if (printed) openTicket(r.sale_id, true, toast, { openDrawer: cash })
      else if (cash && directPrintReady()) void openCashDrawer().catch((e) => toast.error(toUserMessage(e)))
      setDone({ ...r, expectedTotal: totals.total, printed })
      setCart(emptyCart())
      setScan(null)
      scanCache.current.clear() // existencias cambiaron
      void qc.invalidateQueries({ queryKey: cashKey(store.store_id) })
      void qc.invalidateQueries({ queryKey: ['pos-products', store.store_id] })
      void qc.invalidateQueries({ queryKey: ['products', store.store_id] })
      void qc.invalidateQueries({ queryKey: ['sales', store.store_id] })
      void qc.invalidateQueries({ queryKey: ['dashboard', store.store_id] })
    },
    onError: (err) => {
      const hint = errorHint(err)
      if (hint === 'CASH_SESSION_REQUIRED') { setPaying(false); void qc.invalidateQueries({ queryKey: cashKey(store.store_id) }) }
      if (hint === 'INSUFFICIENT_STOCK') void qc.invalidateQueries({ queryKey: ['pos-products', store.store_id] })
    },
  })

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F2' && cart.lines.length > 0 && !paying) { e.preventDefault(); sale.reset(); setPaying(true) }
      if (e.key === 'F4') { e.preventDefault(); searchRef.current?.focus() }
      if (e.key === 'F7') { e.preventDefault(); setConverter(true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [cart.lines.length, paying, sale])

  const canCheckout = cart.lines.length > 0 && issues.length === 0 && !overDiscount && !blockedByCash

  return (
    <div className="-m-4 flex min-h-[calc(100dvh-4rem)] flex-col sm:-m-6 lg:-m-8">
      {/* Barra de caja */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-white px-4 py-2.5 sm:px-6">
        <div className="flex items-center gap-2 text-sm">
          <Wallet className="size-4 text-gray-500" aria-hidden="true" />
          {cash.isLoading ? <Spinner className="size-4" /> : cash.data?.offline ? (
            <span data-testid="cash-offline"><span className="font-medium">{cash.data.register_name}</span> abierta {formatDateTime(cash.data.opened_at, store.timezone)} · {cash.data.partial
              ? <span className="text-amber-800">sin internet: efectivo desde la última descarga <span className="font-semibold tabular">{formatMoney(cash.data.expected_amount, sym)}</span></span>
              : <>efectivo esperado <span className="font-semibold tabular">{formatMoney(cash.data.expected_amount, sym)}</span> <span className="text-amber-800">(calculado sin internet)</span></>}</span>
          ) : cash.data ? (
            <span><span className="font-medium">{cash.data.register_name}</span> abierta {formatDateTime(cash.data.opened_at, store.timezone)}{cash.data.opened_by_me === false && <span data-testid="cash-shared"> por {cash.data.opened_by_name ?? 'el administrador'}</span>} · efectivo esperado <span className="font-semibold tabular">{formatMoney(cash.data.expected_amount, sym)}</span></span>
          ) : <span className="text-gray-600">Sin caja abierta</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" icon={<Ruler className="size-4" />} onClick={() => setConverter(true)} data-testid="open-converter" title="Convertir medidas (F7)">Convertir medidas</Button>
          {canOperateCash && (cash.data
            ? canCloseCash(cash.data) && <Button size="sm" variant="secondary" icon={<LockKeyhole className="size-4" />} onClick={() => { setClosing(cash.data ?? null); setCashDialog('close') }}>Cerrar caja</Button>
            : adminOpens ? <span className="text-sm text-gray-600" data-testid="cash-admin-opens">La caja la abre el administrador</span>
            : <Button size="sm" icon={<Unlock className="size-4" />} onClick={() => setCashDialog('open')} disabled={cash.isLoading || openStatus.isLoading}>Abrir caja</Button>)}
        </div>
      </div>

      <div className="grid flex-1 gap-4 p-4 sm:p-6 lg:grid-cols-[1fr_420px] lg:gap-6">
        {/* Productos */}
        <section aria-label="Productos" className="min-w-0 space-y-4">
          <OfflinePosBanner storeId={store.store_id} />
          {blockedByCash && (adminOpens
            ? <Alert tone="warning" title="La caja está cerrada">Espere a que el administrador abra la caja para vender (o pídale que lo autorice a abrirla hoy).</Alert>
            : <Alert tone="warning" title="Abra su caja para vender">La configuración exige una caja abierta para registrar ventas.</Alert>)}
          <form onSubmit={onSearchSubmit} className="relative">
            <label htmlFor="pos-search" className="sr-only">Buscar producto o escanear código</label>
            <Search className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-gray-400" aria-hidden="true" />
            <input ref={searchRef} id="pos-search" value={search} onChange={(e) => setSearch(e.target.value)} autoFocus autoComplete="off"
              placeholder="Buscar producto o escanear código de barras (F4)"
              className="h-12 w-full rounded-xl border border-line bg-white pl-11 pr-11 text-base shadow-sm focus:border-ink focus:outline-none focus:ring-2 focus:ring-brand/60" />
            <Barcode className="pointer-events-none absolute right-3.5 top-1/2 size-5 -translate-y-1/2 text-gray-300" aria-hidden="true" />
          </form>
          {scan && <ScanBanner scan={scan} currency={sym} canRegister={can('products.manage')} onClose={() => setScan(null)}
            onRegister={() => navigate(`/productos/nuevo?barcode=${encodeURIComponent(scan.code)}`)} />}
          {products.isLoading ? <Spinner /> : products.error ? <Alert tone="error">{toUserMessage(products.error)}</Alert> : (products.data?.length ?? 0) === 0 ? (
            <Card><EmptyState icon={Search} title="Sin productos" description={search ? 'Pruebe con otro nombre o código.' : 'Registre productos en el catálogo para empezar a vender.'} /></Card>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
              {products.data?.map((p) => {
                const out = p.trackInventory && p.stock <= 0 && !allowNegative
                // Tocar cualquier parte de la tarjeta agrega la presentación principal.
                const main = p.presentations.find((x) => x.isBase) ?? p.presentations[0]
                const addMain = () => { if (!out && main) addProduct(p, main.id) }
                return (
                  <Card key={p.id} data-testid="pos-product" onClick={addMain}
                    className={cn('flex flex-col p-3 transition', out ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:border-ink/40 hover:shadow-md')}>
                    <button type="button" disabled={out} aria-label={`Agregar ${p.name}${main ? ` (${main.name})` : ''}`}
                      onClick={(e) => { e.stopPropagation(); addMain() }}
                      className="mb-2 flex items-start justify-between gap-2 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed">
                      <ProductThumb url={p.imagePath ? thumbs[p.imagePath] : undefined} name={p.name} className="size-12" />
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 font-medium leading-snug">{p.name}</p>
                        <p className="text-xs text-gray-500">{p.sku}{p.categoryName ? ` · ${p.categoryName}` : ''}</p>
                      </div>
                      {p.trackInventory && (
                        <Badge tone={out ? 'danger' : 'neutral'} className="shrink-0 tabular">{formatQty(p.stock)} {p.baseSymbol}</Badge>
                      )}
                    </button>
                    <div className="mt-auto flex flex-wrap gap-1.5">
                      {p.presentations.map((pr) => (
                        <button key={pr.id} type="button" disabled={out} onClick={(e) => { e.stopPropagation(); addProduct(p, pr.id) }}
                          className="rounded-lg border border-line bg-mist/60 px-2.5 py-1.5 text-left text-xs hover:border-ink hover:bg-brand-soft disabled:cursor-not-allowed">
                          <span className="block font-medium">{pr.name}</span>
                          <span className="block tabular text-graphite">{formatMoney(pr.price, sym)}</span>
                        </button>
                      ))}
                    </div>
                  </Card>
                )
              })}
            </div>
          )}
        </section>

        {/* Carrito */}
        <section id="venta-actual" aria-label="Venta actual" className="scroll-mt-20 flex flex-col lg:sticky lg:top-20 lg:max-h-[calc(100dvh-7rem)]">
          <Card className="flex min-h-0 flex-1 flex-col">
            <div className="space-y-3 border-b border-line p-4">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 font-semibold"><ShoppingCart className="size-5" /> Venta actual</h2>
                {cart.lines.length > 0 && <Button size="sm" variant="ghost" onClick={() => setCart((c) => ({ ...emptyCart(), customer: c.customer, walkIn: c.walkIn }))}>Vaciar</Button>}
              </div>
              <CustomerPicker storeId={store.store_id} currency={sym} value={cart.customer} onChange={(customer) => setCart((c) => ({ ...c, customer, walkIn: customer ? '' : c.walkIn }))}
                walkIn={cart.walkIn} onWalkInChange={(walkIn) => setCart((c) => ({ ...c, walkIn }))} />
            </div>
            <ul className="min-h-24 flex-1 divide-y divide-line overflow-y-auto">
              {cart.lines.length === 0 && <li className="p-6 text-center text-sm text-gray-500">Agregue productos desde la lista o escanee un código.<span className="mt-1 block text-xs">¿Varias unidades? Escriba <kbd className="rounded border border-line px-1 font-mono">3*</kbd> y escanee.</span></li>}
              {cart.lines.map((l) => {
                const p = presentationOf(l)
                const issue = issueFor(l.key)
                return (
                  <li key={l.key} data-line={`${l.productId}:${l.presentationId}`}
                    className={cn('space-y-2 p-3 transition-colors duration-700', flash?.id === `${l.productId}:${l.presentationId}` && 'bg-brand-soft')}>
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 text-sm font-medium leading-snug">{l.productName}</p>
                      <button type="button" aria-label={`Quitar ${l.productName}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} className="rounded p-1 text-gray-400 hover:bg-mist hover:text-red-600">
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select aria-label="Presentación" value={l.presentationId} onChange={(e) => editLine(l.key, (x) => ({ ...x, presentationId: e.target.value }))}
                        className="h-8 rounded-md border border-line bg-white px-2 text-sm">
                        {l.presentations.map((pr) => <option key={pr.id} value={pr.id}>{pr.name} · {formatMoney(pr.price, sym)}</option>)}
                      </select>
                      <div className="flex items-center rounded-md border border-line">
                        <button type="button" aria-label="Menos" className="grid size-8 place-items-center hover:bg-mist" onClick={() => editLine(l.key, (x) => ({ ...x, quantity: Math.max(round2(x.quantity - 1), p.allowsFraction ? 0.25 : 1) }))}><Minus className="size-3.5" /></button>
                        <QtyInput value={l.quantity} onChange={(q) => editLine(l.key, (x) => ({ ...x, quantity: q }))}
                          onAmount={p.allowsFraction && p.price > 0 ? (seed) => {
                            setAmountFor({ key: l.key, seed })
                            const v = parseDecimal(seed)
                            const sol = v !== null && !Number.isNaN(v) && Math.round(v * 100) / 100 === v ? solveForAmount(v, p.price) : null
                            if (sol) setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, quantity: sol.value } : x)))
                          } : undefined} />
                        <button type="button" aria-label="Más" className="grid size-8 place-items-center hover:bg-mist" onClick={() => editLine(l.key, (x) => ({ ...x, quantity: round2(x.quantity + 1) }))}><Plus className="size-3.5" /></button>
                      </div>
                      {p.allowsFraction && p.price > 0 && amountFor?.key !== l.key && (
                        <button type="button" title="Vender por monto: escriba cuánto dinero quiere llevar el cliente" aria-label={`Vender ${l.productName} por monto`}
                          className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-md border border-line px-2 text-xs font-semibold hover:bg-mist" onClick={() => setAmountFor({ key: l.key, seed: '' })}><Coins className="size-3.5" aria-hidden="true" />Por monto</button>
                      )}
                      {can('products.manage') && (
                        <button type="button" title="Cambiar el precio de este producto (queda guardado para las siguientes ventas)" aria-label={`Cambiar precio de ${l.productName}`} data-testid="pos-change-price"
                          className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-md border border-line px-2 text-xs font-semibold hover:bg-mist"
                          onClick={() => setPriceFor({ productName: l.productName, presentationId: p.id, name: p.name, price: p.price })}><Pencil className="size-3.5" aria-hidden="true" />Precio</button>
                      )}
                      <span className="ml-auto text-sm font-semibold tabular">{formatMoney(lineNet(l), sym)}</span>
                    </div>
                    {amountFor?.key === l.key && p.allowsFraction && p.price > 0 && (
                      <AmountRow seed={amountFor.seed} price={p.price} unitName={p.name} factor={p.factor} baseSymbol={l.baseSymbol} currency={sym}
                        onQuantity={(q) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, quantity: q } : x)))}
                        onClose={() => setAmountFor(null)} />
                    )}
                    {amountFor?.key !== l.key && p.allowsFraction && isPoundSymbol(l.baseSymbol) && !Number.isInteger(lineBaseQty(l)) && (
                      <p className="text-xs text-gray-500">{poundsAndOunces(lineBaseQty(l))}</p>
                    )}
                    {can('sales.discount') && (
                      <label className="flex items-center justify-end gap-2 text-xs text-gray-500">
                        Descuento
                        <MoneyInput value={l.discount} onChange={(d) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, discount: d } : x)))} />
                      </label>
                    )}
                    {issue && <p className="flex items-center gap-1 text-xs font-medium text-red-600"><AlertTriangle className="size-3.5" />{issue}</p>}
                  </li>
                )
              })}
            </ul>
            <div className="space-y-2 border-t border-line p-4 text-sm">
              <div className="flex justify-between"><span>Subtotal</span><span className="tabular">{formatMoney(totals.subtotal, sym)}</span></div>
              {can('sales.discount') && (
                <div className="flex items-center justify-between gap-2">
                  <span>Descuento general</span>
                  <input aria-label="Descuento general" inputMode="decimal" value={cart.globalDiscount} onChange={(e) => setCart((c) => ({ ...c, globalDiscount: e.target.value }))}
                    placeholder="0.00" className="h-8 w-28 rounded-md border border-line px-2 text-right tabular" />
                </div>
              )}
              {totals.discount > 0 && (
                <div className={cn('flex justify-between', overDiscount ? 'text-red-600' : 'text-gray-600')}>
                  <span>Descuentos ({totals.discountPercent}%{overDiscount ? ` · máx. ${maxPct}%` : ''})</span>
                  <span className="tabular">−{formatMoney(totals.discount, sym)}</span>
                </div>
              )}
              <div className="flex items-end justify-between pt-1">
                <span className="font-semibold">Total</span>
                <span className="text-3xl font-bold tabular">{formatMoney(totals.total, sym)}</span>
              </div>
              <Button size="lg" className="mt-2 w-full" disabled={!canCheckout} onClick={() => { sale.reset(); setPaying(true) }}>
                Cobrar {formatMoney(totals.total, sym)} <span className="hidden font-normal opacity-70 lg:inline">(F2)</span>
              </Button>
            </div>
          </Card>
        </section>
      </div>

      {/* Barra inferior en celulares: total y cobro siempre a mano */}
      {cart.lines.length > 0 && (
        <div className="sticky bottom-0 z-20 flex items-center gap-3 border-t border-line bg-white px-4 py-3 shadow-[0_-4px_12px_rgba(0,0,0,0.06)] lg:hidden">
          <a href="#venta-actual" className="min-w-0 flex-1">
            <span className="block text-xs text-gray-500">{cart.lines.length} {cart.lines.length === 1 ? 'producto' : 'productos'} · ver venta</span>
            <span className="block text-xl font-bold tabular">{formatMoney(totals.total, sym)}</span>
          </a>
          <Button size="lg" disabled={!canCheckout} onClick={() => { sale.reset(); setPaying(true) }}>Cobrar</Button>
        </div>
      )}

      {paying && (
        <PaymentDialog storeId={store.store_id} total={totals.total} currency={sym} customer={cart.customer}
          onCustomerChange={(customer) => setCart((c) => ({ ...c, customer, walkIn: customer ? '' : c.walkIn }))} busy={sale.isPending} error={sale.error}
          onConfirm={(d) => sale.mutate(d)} onClose={() => { setPaying(false); setScan((x) => (x?.kind === 'error' && x.paying ? null : x)) }}
          scanNotice={scan?.kind === 'error' && scan.paying ? scan.message : null} />
      )}
      {done && (
        <Dialog open onClose={() => { setDone(null); searchRef.current?.focus() }} size="sm" title="Venta registrada"
          footer={<>
            <Button variant="secondary" icon={<Printer className="size-4" />} onClick={() => openTicket(done.sale_id, true, toast)}>{printVerb()} ticket</Button>
            <Button onClick={() => { setDone(null); searchRef.current?.focus() }}>Nueva venta</Button>
          </>}>
          <div className="space-y-3 text-center">
            <CheckCircle2 className="mx-auto size-12 text-emerald-600" aria-hidden="true" />
            {done.printed && <p className="text-sm text-gray-500">Se abrió el ticket para imprimir.</p>}
            <p className="text-lg font-semibold">{done.invoice_code}</p>
            {done.existing && (Math.abs(done.total - done.expectedTotal) < 0.005
              ? <Alert tone="info">Esta venta ya se había registrado (por ejemplo, al reintentar con internet lento); no se duplicó.</Alert>
              : <Alert tone="warning">Esta venta ya se había registrado en un intento anterior por {formatMoney(done.total, sym)}, y no por {formatMoney(done.expectedTotal, sym)} como estaba en pantalla. No se cobró dos veces. Revise el ticket y, si falta algo, haga una venta nueva.</Alert>)}
            <p className="text-sm text-gray-600">Total {formatMoney(done.total, sym)}</p>
            {done.change_amount > 0 && <p className="rounded-xl bg-brand-soft py-3 text-2xl font-bold">Vuelto {formatMoney(done.change_amount, sym)}</p>}
            {canPrintDialog() && (
              <label className="flex cursor-pointer items-center justify-center gap-2 pt-1 text-sm text-gray-600">
                <input type="checkbox" className="size-4 accent-ink" checked={autoPrint} onChange={(e) => toggleAutoPrint(e.target.checked)} data-testid="auto-print" />
                Imprimir el ticket automáticamente al cobrar (en este equipo)
              </label>
            )}
          </div>
        </Dialog>
      )}
      {priceFor && (
        <ChangePriceDialog target={priceFor} currency={sym} onClose={() => setPriceFor(null)}
          onSaved={(price) => {
            // Todas las líneas con esa presentación toman el precio nuevo; las búsquedas se vuelven a pedir.
            setLines((ls) => ls.map((x) => ({ ...x, presentations: x.presentations.map((pr) => (pr.id === priceFor.presentationId ? { ...pr, price } : pr)) })))
            scanCache.current.clear()
            void qc.invalidateQueries()
          }} />
      )}
      {converter && <UnitConverterDialog onClose={() => { setConverter(false); searchRef.current?.focus() }} />}
      {cashDialog === 'open' && <OpenCashDialog storeId={store.store_id} onClose={() => setCashDialog(null)} />}
      {cashDialog === 'close' && closing && (
        <CloseCashDialog storeId={store.store_id} session={closing} currency={sym} timeZone={store.timezone} onClose={() => setCashDialog(null)} />
      )}
    </div>
  )
}

function QtyInput({ value, onChange, onAmount }: { value: number; onChange: (n: number) => void; onAmount?: (seed: string) => void }) {
  const [text, setText] = useState(String(value))
  const [prev, setPrev] = useState(value)
  if (prev !== value) { setPrev(value); setText(String(value)) }
  return (
    <input aria-label="Cantidad" inputMode="decimal" value={text} className="h-8 w-16 border-x border-line text-center text-sm tabular focus:outline-none"
      title={onAmount ? 'Escriba $ y un monto (p. ej. $100) para vender por monto' : undefined}
      onChange={(e) => {
        const shortcut = amountShortcut(e.target.value)
        if (shortcut !== null && onAmount) { setText(String(value)); onAmount(shortcut); return }
        setText(e.target.value); const n = parseDecimal(e.target.value); if (n !== null && !Number.isNaN(n) && n > 0) onChange(Math.round(n * 1e4) / 1e4)
      }} />
  )
}

/** «Vender por monto»: el cajero escribe cuánto dinero quiere llevar el cliente y se calcula la cantidad. */
function AmountRow({ seed, price, unitName, factor, baseSymbol, currency, onQuantity, onClose }: {
  seed: string; price: number; unitName: string; factor: number; baseSymbol: string; currency: string
  onQuantity: (q: number) => void; onClose: () => void
}) {
  const [text, setText] = useState(seed)
  const n = parseDecimal(text)
  const amount = n !== null && !Number.isNaN(n) ? n : null
  const sol = amount !== null ? solveForAmount(amount, price) : null
  const badCents = amount !== null && Math.round(amount * 100) / 100 !== amount
  const apply = (t: string) => {
    setText(t)
    const v = parseDecimal(t)
    if (v === null || Number.isNaN(v) || Math.round(v * 100) / 100 !== v) return
    const s = solveForAmount(v, price)
    if (s) onQuantity(s.value)
  }
  const baseQty = sol ? Math.round(sol.value * factor * 1e4) / 1e4 : 0
  return (
    <div className="space-y-1 rounded-lg bg-brand-soft p-2">
      <div className="flex items-center gap-2">
        <label className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium">
          ¿Cuánto dinero quiere llevar?
          <span className="flex items-center rounded-md border border-line bg-white">
            <span className="pl-2 text-sm text-gray-500">{currency}</span>
            <input aria-label="Monto a vender" inputMode="decimal" autoFocus value={text} placeholder="100" onChange={(e) => apply(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') onClose() }}
              className="h-8 w-24 rounded-md px-2 text-right text-sm tabular focus:outline-none" />
          </span>
        </label>
        <Button size="sm" variant="secondary" className="ml-auto" onClick={onClose}>Listo</Button>
      </div>
      {badCents ? (
        <p className="text-xs font-medium text-red-600">Use como máximo 2 decimales en el monto.</p>
      ) : sol && (
        <>
          <p className="text-xs">
            Lleva <b className="tabular">{formatQty(sol.value, 3)} {factor === 1 && baseSymbol ? baseSymbol : unitName}</b>
            {factor !== 1 && <> = <span className="tabular">{formatQty(baseQty, 3)} {baseSymbol}</span></>}
            {isPoundSymbol(baseSymbol) && <> ({poundsAndOunces(baseQty)})</>}
          </p>
          {!sol.exact && (
            <p className="flex items-center gap-1 text-xs font-medium text-amber-700">
              <AlertTriangle className="size-3.5" />No se puede cobrar exactamente {formatMoney(amount, currency)}. Lo más cercano es {formatMoney(sol.total, currency)}.
            </p>
          )}
        </>
      )}
    </div>
  )
}

/** Cambia el precio guardado de la presentación (opción B): vale para esta venta y las siguientes. */
function ChangePriceDialog({ target, currency, onClose, onSaved }: {
  target: { productName: string; presentationId: string; name: string; price: number }
  currency: string
  onClose: () => void
  onSaved: (price: number) => void
}) {
  const toast = useToast()
  const [text, setText] = useState(target.price.toFixed(2))
  const [error, setError] = useState<string | null>(null)
  const v = parseDecimal(text)
  const m = useSafeMutation({
    mutationFn: () => setPresentationPrice(target.presentationId, v as number),
    onSuccess: () => { onSaved(v as number); toast.success(`Precio de ${target.productName} (${target.name}): ${formatMoney(v, currency)}.`); onClose() },
  })
  const submit = (e?: FormEvent) => {
    e?.preventDefault()
    if (v === null || Number.isNaN(v) || !isValidAmount(v, 2)) return setError('Escriba un precio válido.')
    setError(null); m.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={m.isPending} size="sm" title="Cambiar precio"
      description={`${target.productName} · ${target.name}. Queda guardado: se usa en esta venta y en las siguientes.`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={() => submit()} loading={m.isPending} data-testid="pos-price-save">Guardar precio</Button></>}>
      <form onSubmit={submit} className="space-y-3">
        {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
        <p className="text-sm text-gray-600">Precio actual: <span className="font-semibold">{formatMoney(target.price, currency)}</span></p>
        <label className="block text-sm font-medium">Precio nuevo
          <input autoFocus inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.currentTarget.select()} data-testid="pos-price-input"
            className="mt-1 h-10 w-full rounded-md border border-line px-3 text-right text-lg tabular outline-none focus:border-ink focus:ring-2 focus:ring-brand/40" />
        </label>
      </form>
    </Dialog>
  )
}

function MoneyInput({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(value ? String(value) : '')
  return (
    <input inputMode="decimal" value={text} placeholder="0.00" className="h-7 w-24 rounded-md border border-line px-2 text-right tabular"
      onChange={(e) => { setText(e.target.value); const n = parseDecimal(e.target.value); onChange(n !== null && !Number.isNaN(n) && n >= 0 ? round2(n) : 0) }} />
  )
}

/** Aviso grande con la última lectura: qué se agregó, a qué precio y cuántos van. */
function ScanBanner({ scan, currency, canRegister, onClose, onRegister }: {
  scan: ScanStatus; currency: string; canRegister: boolean; onClose: () => void; onRegister: () => void
}) {
  const tone = scan.kind === 'ok' ? 'border-emerald-300 bg-emerald-50' : scan.kind === 'warn' ? 'border-amber-300 bg-amber-50'
    : scan.kind === 'loading' ? 'border-line bg-white' : 'border-red-300 bg-red-50'
  return (
    <div role="status" aria-live="polite" data-testid="scan-status" className={cn('flex items-start gap-3 rounded-xl border-2 p-3', tone)}>
      <span className="mt-0.5 shrink-0">
        {scan.kind === 'loading' ? <Spinner className="size-5" />
          : scan.kind === 'ok' ? <CheckCircle2 className="size-6 text-emerald-600" aria-hidden="true" />
          : scan.kind === 'warn' ? <AlertTriangle className="size-6 text-amber-600" aria-hidden="true" />
          : <XCircle className="size-6 text-red-600" aria-hidden="true" />}
      </span>
      <div className="min-w-0 flex-1">
        {scan.kind === 'loading' ? (
          <p className="text-sm text-gray-600">Buscando código <span className="font-mono">{scan.code}</span>…</p>
        ) : scan.kind === 'ok' || scan.kind === 'warn' ? (
          <>
            <p className="font-semibold leading-snug">{scan.added === 1 ? 'Agregado' : `Agregados ${formatQty(scan.added)}`}: {scan.name}</p>
            <p className="text-sm text-graphite">
              {scan.presentation} · <span className="font-semibold tabular">{formatMoney(scan.price, currency)}</span> · en la venta: <span className="font-semibold tabular">{formatQty(scan.inCart)}</span>
            </p>
            {scan.note && <p className="text-sm font-medium text-amber-800">{scan.note}</p>}
          </>
        ) : (
          <>
            <p className="font-semibold leading-snug">{scan.kind === 'missing' ? 'Código no registrado' : 'No se agregó'}</p>
            <p className="text-sm text-graphite">{'message' in scan && scan.message}</p>
            <p className="mt-0.5 flex items-center gap-1 font-mono text-xs text-gray-500"><ScanLine className="size-3.5" aria-hidden="true" />{scan.code}</p>
            {scan.kind === 'missing' && (canRegister
              ? <Button size="sm" className="mt-2" icon={<PackagePlus className="size-4" />} onClick={onRegister}>Registrar producto con este código</Button>
              : <p className="mt-1 text-xs text-gray-600">Busque el producto por nombre o pida a un administrador que registre el código.</p>)}
          </>
        )}
      </div>
      {scan.kind !== 'loading' && (
        <button type="button" onClick={onClose} aria-label="Cerrar aviso" className="shrink-0 rounded p-1 text-gray-500 hover:bg-black/5"><XCircle className="size-4" /></button>
      )}
    </div>
  )
}

import { useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { Td, Tr } from '@/components/ui/Table'
import { Spinner } from '@/components/ui/Spinner'
import { useToast } from '@/components/ui/toastContext'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { toUserMessage } from '@/lib/errors'
import { formatMoney, formatQty } from '@/lib/format'
import { isValidAmount, parseDecimal } from '@/lib/numbers'
import { cn } from '@/lib/cn'
import { profitOf } from './profit'
import { adjustInventory, changeProductBaseUnit, setPresentationPrice, setProductBarcode, setProductCost, type ProductListRow, type UnitRow } from './catalog.service'
import { catalogKeys } from './hooks'

/** Ganancia y % en una sola celda (edición rápida, para que quepa en laptops). */
function ProfitCell({ price, cost, currency }: { price: number | null; cost: number | null; currency: string }) {
  const g = profitOf(price, cost)
  if (!g || Number(cost) <= 0) {
    return <Td className="px-2 text-right" data-testid="profit"><span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-800">Sin costo</span></Td>
  }
  const tone = g.amount < 0 ? 'text-red-700 font-semibold' : g.amount === 0 ? 'text-amber-700' : 'text-emerald-700'
  return (
    <Td className="whitespace-nowrap px-2 text-right tabular" data-testid="profit">
      <span className={tone}>{formatMoney(g.amount, currency)}</span>
      {g.pct !== null && <span className={cn('block text-xs', tone)} data-testid="profit-pct">{g.pct.toFixed(1)} %</span>}
    </Td>
  )
}

export function ProfitCells({ price, cost, currency, className }: { price: number | null; cost: number | null; currency: string; className?: string }) {
  const g = profitOf(price, cost)
  // Costo 0 o vacío: la ganancia no es real; se marca para revisar.
  if (!g || Number(cost) <= 0) {
    return (
      <>
        <Td className={cn('whitespace-nowrap text-right', className)} data-testid="profit"><span className="rounded bg-amber-50 px-1.5 py-0.5 text-xs font-medium text-amber-800">Sin costo</span></Td>
        <Td className={cn('text-right text-gray-400', className)} data-testid="profit-pct">—</Td>
      </>
    )
  }
  const tone = g.amount < 0 ? 'text-red-700 font-semibold' : g.amount === 0 ? 'text-amber-700' : 'text-emerald-700'
  return (
    <>
      <Td className={cn('whitespace-nowrap text-right tabular', className)} data-testid="profit"><span className={tone}>{formatMoney(g.amount, currency)}</span></Td>
      <Td className={cn('whitespace-nowrap text-right tabular', className)} data-testid="profit-pct"><span className={tone}>{g.pct !== null ? `${g.pct.toFixed(1)} %` : '—'}</span></Td>
    </>
  )
}

/** Campo que guarda al salir o con Enter; Esc deshace. */
function InlineCell<T>({ shown, label, prefix, width, inputMode, placeholder, barcode, parse, onSave }: {
  shown: string
  /** Recibe lo que lee el lector de código de barras y lo guarda al instante. */
  barcode?: boolean
  label: string
  prefix?: string
  width: string
  inputMode: 'decimal' | 'text'
  placeholder?: string
  /** Devuelve el valor a guardar, o undefined si el texto no es válido. */
  parse: (text: string) => T | undefined
  onSave: (v: T) => Promise<unknown>
}) {
  const [text, setText] = useState(shown)
  const [base, setBase] = useState(shown)
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  // Si el valor cambia desde el servidor (otro equipo o tras guardar), se refleja.
  if (shown !== base) { setBase(shown); setText(shown) }
  const commit = async () => {
    if (text.trim() === shown.trim()) { setText(shown); return }
    const v = parse(text)
    if (v === undefined) { setState('error'); return }
    setState('saving')
    try { await onSave(v); setState('saved'); setTimeout(() => setState('idle'), 1500) }
    catch { setText(shown); setState('idle') }
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur()
    if (e.key === 'Escape') { setText(shown); setState('idle'); e.currentTarget.blur() }
  }
  return (
    <div className={cn('relative', width)}>
      {prefix && <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-gray-400">{prefix}</span>}
      <input
        aria-label={label}
        inputMode={inputMode}
        value={text}
        placeholder={placeholder}
        {...(barcode ? { 'data-barcode-field': '', 'data-barcode-commit': '' } : {})}
        onChange={(e) => { setText(e.target.value); if (state === 'error') setState('idle') }}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => void commit()}
        onKeyDown={onKey}
        disabled={state === 'saving'}
        title={state === 'error' ? 'Valor no válido' : undefined}
        className={cn('h-9 w-full rounded-md border bg-white pr-6 text-sm outline-none focus:border-ink focus:ring-2 focus:ring-brand/40',
          prefix ? 'pl-7 text-right tabular' : inputMode === 'decimal' ? 'pl-2 text-right tabular' : 'pl-2', state === 'error' ? 'border-red-500 bg-red-50' : 'border-line')}
      />
      <span className="absolute right-1.5 top-1/2 -translate-y-1/2">
        {state === 'saving' ? <Spinner className="size-3.5" /> : state === 'saved' ? <Check className="size-4 text-emerald-600" aria-label="Guardado" /> : null}
      </span>
    </div>
  )
}

const parseMoney = (t: string) => { const n = parseDecimal(t); return isValidAmount(n, 2) ? n : undefined }
const parseCode = (t: string) => { const c = t.trim(); return c === '' || /^[A-Za-z0-9-]{4,64}$/.test(c) ? c : undefined }
const money = (v: number | string | null) => (v === null ? '' : Number(v).toFixed(2))
const qtyText = (v: number | string | null) => (v === null ? '' : String(Number(v)))

export function QuickEditRow({ storeId, row, units, showCost, canAdjust, currency, onUnitChange }: {
  storeId: string
  row: ProductListRow
  units: UnitRow[]
  showCost: boolean
  canAdjust: boolean
  currency: string
  onUnitChange: (row: ProductListRow, unit: UnitRow) => void
}) {
  const [fracSaving, setFracSaving] = useState(false)
  const qc = useQueryClient()
  const toast = useToast()
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: catalogKeys.products(storeId) })
    void qc.invalidateQueries({ queryKey: catalogKeys.product(storeId, row.id as string) })
    void qc.invalidateQueries({ queryKey: catalogKeys.presentations(row.id as string) })
    void qc.invalidateQueries({ queryKey: ['pos-products', storeId] })
  }
  const price = useSafeMutation({
    mutationFn: (n: number) => setPresentationPrice(row.base_product_unit_id as string, n),
    onSuccess: refresh,
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const cost = useSafeMutation({
    mutationFn: (n: number) => setProductCost(storeId, row.id as string, n, 'Cambio rápido desde la lista'),
    onSuccess: refresh,
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const barcode = useSafeMutation({
    mutationFn: (c: string) => setProductBarcode(row.id as string, c),
    onSuccess: refresh,
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const setFraction = async (on: boolean) => {
    setFracSaving(true)
    try {
      await changeProductBaseUnit(storeId, row.id as string, row.base_unit_id as string, on)
      toast.success(on ? `«${row.name}» ahora se vende con decimales.` : `«${row.name}» solo se vende en enteros.`)
      refresh()
    } catch (e) { toast.error(toUserMessage(e)) } finally { setFracSaving(false) }
  }
  const stock = useSafeMutation({
    // Conteo físico: deja la existencia en el número escrito; queda en el kardex.
    mutationFn: (n: number) => adjustInventory(storeId, {
      productId: row.id as string, mode: 'set', quantity: n, reason: 'Conteo desde la lista de productos',
      productUnitId: null, unitCost: null, clientOpId: crypto.randomUUID(),
    }),
    onSuccess: () => { refresh(); void qc.invalidateQueries({ queryKey: catalogKeys.kardex(storeId) }) },
    onError: (e) => toast.error(toUserMessage(e)),
  })
  const parseStock = (t: string) => {
    const n = parseDecimal(t)
    if (!isValidAmount(n, 4)) return undefined
    if (!row.base_allows_fraction && !Number.isInteger(n)) { toast.error('Este producto no admite decimales. Marque «Decimales» primero.'); return undefined }
    return n
  }
  const name = row.name ?? ''
  return (
    <Tr data-testid="quick-row">
      <Td className="px-3">
        <div className="flex items-center gap-3">
          <div className="min-w-0">
            <Link to={`/productos/${row.id}`} className="font-medium hover:underline">{name}</Link>
            <p className="mb-1 text-xs text-gray-500">{row.sku} · {row.presentations_count} present.</p>
            <InlineCell shown={row.barcode ?? ''} label={`Código de barras o QR de ${name}`} width="w-40" inputMode="text" placeholder="Código / QR" barcode
              parse={parseCode} onSave={(c) => barcode.mutateAsync(c)} />
          </div>
        </div>
      </Td>
      <Td className="px-2">
        <select
          aria-label={`Unidad de ${name}`}
          value={row.base_unit_id ?? ''}
          onChange={(e) => { const u = units.find((x) => x.id === e.target.value); if (u) onUnitChange(row, u) }}
          className="h-9 rounded-md border border-line bg-white px-2 text-sm outline-none focus:border-ink focus:ring-2 focus:ring-brand/40"
        >
          {units.filter((u) => u.active || u.id === row.base_unit_id).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <label className="mt-1.5 flex items-center gap-1.5 text-xs text-graphite">
          <input type="checkbox" className="size-4 accent-ink" aria-label={`Permite decimales en ${name}`} data-testid="quick-fraction"
            checked={!!row.base_allows_fraction} disabled={fracSaving} onChange={(e) => void setFraction(e.target.checked)} />
          Decimales {fracSaving && <Spinner className="size-3" />}
        </label>
      </Td>
      <Td className="whitespace-nowrap px-2 text-right tabular">
        {!row.track_inventory ? <span className="text-gray-400">No controla</span> : canAdjust ? (
          <div className="flex items-center justify-end gap-1.5">
            <InlineCell shown={qtyText(row.quantity)} label={`Existencia de ${name}`} width="w-24" inputMode="decimal" parse={parseStock} onSave={(n) => stock.mutateAsync(n)} />
            <span className="w-8 text-left text-xs text-gray-500">{row.base_unit_symbol}</span>
          </div>
        ) : <>{formatQty(row.quantity)} {row.base_unit_symbol}</>}
      </Td>
      {showCost && (
        <Td className="px-2 text-right">
          <InlineCell shown={money(row.avg_cost)} label={`Costo de ${name}`} prefix={currency} width="ml-auto w-28" inputMode="decimal" parse={parseMoney} onSave={(n) => cost.mutateAsync(n)} />
        </Td>
      )}
      <Td className="px-2 text-right">
        <InlineCell shown={money(row.base_price)} label={`Precio de ${name}`} prefix={currency} width="ml-auto w-28" inputMode="decimal" parse={parseMoney} onSave={(n) => price.mutateAsync(n)} />
      </Td>
      {showCost && <ProfitCell price={row.base_price === null ? null : Number(row.base_price)} cost={row.avg_cost === null ? null : Number(row.avg_cost)} currency={currency} />}
    </Tr>
  )
}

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
import { setPresentationPrice, setProductCost, type ProductListRow, type UnitRow } from './catalog.service'
import { catalogKeys } from './hooks'
import { ProductThumb } from './ProductThumb'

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

/** Campo de dinero que guarda al salir o con Enter; Esc deshace. */
function MoneyCell({ value, label, currency, onSave }: { value: number | null; label: string; currency: string; onSave: (n: number) => Promise<unknown> }) {
  const shown = value === null ? '' : Number(value).toFixed(2)
  const [text, setText] = useState(shown)
  const [base, setBase] = useState(shown)
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  // Si el valor cambia desde el servidor (otro equipo o tras guardar), se refleja.
  if (shown !== base) { setBase(shown); setText(shown) }
  const commit = async () => {
    const n = parseDecimal(text)
    if (text.trim() === shown || n === Number(value)) { setText(shown); return }
    if (!isValidAmount(n, 2)) { setState('error'); return }
    setState('saving')
    try { await onSave(n); setState('saved'); setTimeout(() => setState('idle'), 1500) }
    catch { setText(shown); setState('idle') }
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur()
    if (e.key === 'Escape') { setText(shown); setState('idle'); e.currentTarget.blur() }
  }
  return (
    <div className="relative ml-auto w-32">
      <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-xs text-gray-400">{currency}</span>
      <input
        aria-label={label}
        inputMode="decimal"
        value={text}
        onChange={(e) => { setText(e.target.value); if (state === 'error') setState('idle') }}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => void commit()}
        onKeyDown={onKey}
        disabled={state === 'saving'}
        className={cn('h-9 w-full rounded-md border bg-white pl-8 pr-6 text-right tabular text-sm outline-none focus:border-ink focus:ring-2 focus:ring-brand/40',
          state === 'error' ? 'border-red-500 bg-red-50' : 'border-line')}
      />
      <span className="absolute right-1.5 top-1/2 -translate-y-1/2">
        {state === 'saving' ? <Spinner className="size-3.5" /> : state === 'saved' ? <Check className="size-4 text-emerald-600" aria-label="Guardado" /> : null}
      </span>
    </div>
  )
}

export function QuickEditRow({ storeId, row, units, thumb, showCost, currency, onUnitChange }: {
  storeId: string
  row: ProductListRow
  units: UnitRow[]
  thumb: string | undefined
  showCost: boolean
  currency: string
  onUnitChange: (row: ProductListRow, unit: UnitRow) => void
}) {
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
  const name = row.name ?? ''
  return (
    <Tr data-testid="quick-row">
      <Td>
        <div className="flex items-center gap-3">
          <ProductThumb url={thumb} name={name} />
          <div className="min-w-0">
            <Link to={`/productos/${row.id}`} className="font-medium hover:underline">{name}</Link>
            <p className="text-xs text-gray-500">{row.sku} · {row.presentations_count} present.</p>
          </div>
        </div>
      </Td>
      <Td>
        <select
          aria-label={`Unidad de ${name}`}
          value={row.base_unit_id ?? ''}
          onChange={(e) => { const u = units.find((x) => x.id === e.target.value); if (u) onUnitChange(row, u) }}
          className="h-9 rounded-md border border-line bg-white px-2 text-sm outline-none focus:border-ink focus:ring-2 focus:ring-brand/40"
        >
          {units.filter((u) => u.active || u.id === row.base_unit_id).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </Td>
      <Td className="whitespace-nowrap text-right tabular">
        {row.track_inventory ? <>{formatQty(row.quantity)} {row.base_unit_symbol}</> : <span className="text-gray-400">No controla</span>}
      </Td>
      {showCost && (
        <Td className="text-right">
          <MoneyCell value={row.avg_cost === null ? null : Number(row.avg_cost)} label={`Costo de ${name}`} currency={currency} onSave={(n) => cost.mutateAsync(n)} />
        </Td>
      )}
      <Td className="text-right">
        <MoneyCell value={row.base_price === null ? null : Number(row.base_price)} label={`Precio de ${name}`} currency={currency} onSave={(n) => price.mutateAsync(n)} />
      </Td>
      {showCost && <ProfitCells price={row.base_price === null ? null : Number(row.base_price)} cost={row.avg_cost === null ? null : Number(row.avg_cost)} currency={currency} />}
    </Tr>
  )
}

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { ArrowDownToLine, ArrowUpFromLine, ClipboardCheck, Save } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { SelectField, TextField } from '@/components/ui/Field'
import { useToast } from '@/components/ui/toastContext'
import { useAuth } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { formatQty } from '@/lib/format'
import { cn } from '@/lib/cn'
import { isValidAmount, newOpId, parseDecimal } from '@/lib/numbers'
import { adjustInventory, fetchPresentations, type AdjustMode } from '@/features/catalog/catalog.service'
import { catalogKeys } from '@/features/catalog/hooks'

export interface AdjustTarget {
  id: string
  name: string
  quantity: number
  base_unit_symbol: string
}

const MODES: Array<{ value: AdjustMode; label: string; icon: typeof ArrowDownToLine; hint: string }> = [
  { value: 'in', label: 'Entrada', icon: ArrowDownToLine, hint: 'Suma a la existencia (donación, devolución a bodega, corrección).' },
  { value: 'out', label: 'Salida', icon: ArrowUpFromLine, hint: 'Resta de la existencia (merma, daño, vencimiento, consumo interno).' },
  { value: 'set', label: 'Conteo físico', icon: ClipboardCheck, hint: 'Indique lo que contó; se registra solo la diferencia.' },
]
const REASONS: Record<AdjustMode, string[]> = {
  in: ['Entrada de mercadería', 'Corrección de inventario', 'Devolución a bodega', 'Donación de proveedor'],
  out: ['Producto dañado', 'Producto vencido', 'Merma', 'Consumo interno'],
  set: ['Inventario físico mensual', 'Inventario físico anual'],
}

/** quick: «Agregar existencia» de un toque (solo entrada, motivo ya puesto y botones +1, +5…). */
export function AdjustStockDialog({ storeId, product, onClose, quick = false }: { storeId: string; product: AdjustTarget; onClose: () => void; quick?: boolean }) {
  const toast = useToast()
  const qc = useQueryClient()
  const { can } = useAuth()
  const canCost = can('products.view_cost')
  const presentations = useQuery({ queryKey: catalogKeys.presentations(product.id), queryFn: () => fetchPresentations(product.id) })
  const [opId] = useState(newOpId)
  const [mode, setMode] = useState<AdjustMode>('in')
  const [puId, setPuId] = useState('')
  const [qty, setQty] = useState('')
  const [cost, setCost] = useState('')
  const [reason, setReason] = useState(quick ? 'Entrada de mercadería' : '')
  const [error, setError] = useState<string | null>(null)

  const list = (presentations.data ?? []).filter((p) => p.active)
  const base = list.find((p) => p.is_base)
  const selected = list.find((p) => p.id === puId) ?? base
  const factor = selected ? Number(selected.factor) : 1
  const q = parseDecimal(qty)
  const baseQty = q !== null && !Number.isNaN(q) ? Math.round(q * factor * 1e4) / 1e4 : null
  const result = baseQty === null ? null : mode === 'in' ? product.quantity + baseQty : mode === 'out' ? product.quantity - baseQty : baseQty

  const save = useSafeMutation({
    mutationFn: () => adjustInventory(storeId, {
      productId: product.id,
      mode,
      quantity: q as number,
      reason,
      productUnitId: selected && !selected.is_base ? selected.id : null,
      unitCost: mode === 'in' && canCost ? parseDecimal(cost) : null,
      clientOpId: opId,
    }),
    onSuccess: (movementId) => {
      toast.success(movementId === null ? 'El conteo coincide con la existencia; no se registró movimiento.' : quick ? `Listo: se agregaron ${formatQty(baseQty ?? 0)} ${product.base_unit_symbol}. Ahora hay ${formatQty(result ?? 0)} ${product.base_unit_symbol}.` : 'Ajuste registrado en el kardex.')
      void qc.invalidateQueries({ queryKey: catalogKeys.products(storeId) })
      void qc.invalidateQueries({ queryKey: catalogKeys.product(storeId, product.id) })
      void qc.invalidateQueries({ queryKey: catalogKeys.kardex(storeId) })
      void qc.invalidateQueries({ queryKey: ['dashboard', storeId] })
      void qc.invalidateQueries({ queryKey: ['inventory-stock', storeId] })
      onClose()
    },
  })

  const submit = () => {
    if (!selected) return setError('El producto no tiene presentaciones activas.')
    if (q === null || Number.isNaN(q) || q < 0 || (mode !== 'set' && q === 0)) return setError('Indique una cantidad mayor que cero.')
    if (!selected.allows_fraction && !Number.isInteger(q)) return setError(`«${selected.name}» no admite cantidades fraccionadas.`)
    if (!isValidAmount(q, 4)) return setError('Máximo 4 decimales.')
    const c = parseDecimal(cost)
    if (mode === 'in' && canCost && c !== null && !isValidAmount(c, 4)) return setError('Costo no válido.')
    if (reason.trim().length < 3) return setError('Indique el motivo del ajuste.')
    if (mode === 'out' && result !== null && result < 0) return setError('La salida supera la existencia disponible.')
    setError(null)
    save.mutate()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      busy={save.isPending}
      title={quick ? 'Agregar existencia' : 'Ajustar inventario'}
      description={product.name}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={submit} loading={save.isPending} disabled={!presentations.data} icon={<Save className="size-4" />} data-testid="adjust-save">{quick ? 'Agregar' : 'Registrar ajuste'}</Button>
        </>
      }
    >
      {presentations.isLoading ? (
        <Spinner />
      ) : (
        <div className="space-y-4">
          {(error || save.error || presentations.error) && <Alert tone="error">{error ?? toUserMessage(save.error ?? presentations.error)}</Alert>}
          {!quick && <>
          <div role="radiogroup" aria-label="Tipo de ajuste" className="grid grid-cols-3 gap-2">
            {MODES.map((m) => (
              <button
                key={m.value}
                type="button"
                role="radio"
                aria-checked={mode === m.value}
                onClick={() => { setMode(m.value); setReason('') }}
                className={cn('flex flex-col items-center gap-1 rounded-lg border p-3 text-sm font-medium',
                  mode === m.value ? 'border-ink bg-ink text-white' : 'border-line bg-white text-graphite hover:bg-mist')}
              >
                <m.icon className="size-5" aria-hidden="true" /> {m.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-gray-500">{MODES.find((m) => m.value === mode)?.hint}</p>
          </>}

          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label="Presentación" value={selected?.id ?? ''} onChange={(e) => setPuId(e.target.value)}>
              {list.map((p) => (
                <option key={p.id} value={p.id}>{p.name}{p.is_base ? '' : ` (${formatQty(p.factor, 6)} ${product.base_unit_symbol})`}</option>
              ))}
            </SelectField>
            <TextField label={mode === 'set' ? 'Cantidad contada' : 'Cantidad'} required inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus data-testid="adjust-qty" />
          </div>
          {quick && (
            <div className="flex flex-wrap items-center gap-2" aria-label="Sumar rápido">
              <span className="text-xs text-gray-500">Sumar:</span>
              {[1, 5, 10, 12, 24, 50].map((n) => (
                <button key={n} type="button" data-testid={`quick-add-${n}`}
                  onClick={() => { const cur = parseDecimal(qty); setQty(String(Math.round(((cur !== null && !Number.isNaN(cur) ? cur : 0) + n) * 1e4) / 1e4)) }}
                  className="h-10 min-w-12 rounded-lg border border-line bg-white px-3 font-semibold hover:bg-mist">+{n}</button>
              ))}
              {qty && <button type="button" onClick={() => setQty('')} className="text-xs text-gray-500 underline">borrar</button>}
            </div>
          )}
          {mode === 'in' && canCost && (
            <TextField label={`Costo por ${selected?.name.toLowerCase() ?? 'unidad'} (opcional)`} inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)}
              hint="Si lo indica, se recalcula el costo promedio ponderado." />
          )}
          <div>
            <TextField label="Motivo" required value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {REASONS[mode].map((r) => (
                <button key={r} type="button" onClick={() => setReason(r)} className="rounded-full border border-line px-2.5 py-1 text-xs text-graphite hover:bg-mist">{r}</button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 rounded-lg bg-mist p-3 text-sm">
            <div>
              <p className="text-xs text-gray-500">Existencia actual</p>
              <p className="font-semibold tabular">{formatQty(product.quantity)} {product.base_unit_symbol}</p>
            </div>
            <div>
              <p className="text-xs text-gray-500">Quedará en</p>
              <p className={cn('font-semibold tabular', result !== null && result < 0 && 'text-red-600')}>
                {result === null ? '—' : `${formatQty(result)} ${product.base_unit_symbol}`}
              </p>
            </div>
          </div>
        </div>
      )}
    </Dialog>
  )
}

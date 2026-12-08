import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { SelectField, TextField } from '@/components/ui/Field'
import { useToast } from '@/components/ui/toastContext'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { toUserMessage } from '@/lib/errors'
import { formatMoney, formatQty } from '@/lib/format'
import { isValidAmount, parseDecimal } from '@/lib/numbers'
import { setProductCost, type PresentationRow } from './catalog.service'
import { catalogKeys } from './hooks'

/** Cambiar «Lo compró a»: se puede escribir el costo por la unidad base o por una presentación (quintal, saco…). */
export function ChangeCostDialog({ storeId, productId, name, currentCost, basePrice, baseSymbol, presentations, currency, onClose }: {
  storeId: string; productId: string; name: string; currentCost: number; basePrice: number; baseSymbol: string
  presentations: PresentationRow[]; currency: string; onClose: () => void
}) {
  const qc = useQueryClient()
  const toast = useToast()
  const base = presentations.find((p) => p.is_base)
  const [puId, setPuId] = useState(base?.id ?? '')
  const selected = presentations.find((p) => p.id === puId) ?? base
  const factor = selected ? Number(selected.factor) : 1
  const [cost, setCost] = useState(() => String(Math.round(currentCost * factor * 100) / 100))
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const c = parseDecimal(cost)
  const perBase = c !== null && !Number.isNaN(c) && factor > 0 ? Math.round((c / factor) * 1e6) / 1e6 : null
  const gain = perBase !== null ? basePrice - perBase : null

  const save = useSafeMutation({
    mutationFn: () => setProductCost(storeId, productId, perBase as number, reason),
    onSuccess: () => {
      toast.success(`Costo actualizado: ${formatMoney(perBase ?? 0, currency)} por ${baseSymbol}.`)
      void qc.invalidateQueries({ queryKey: catalogKeys.product(storeId, productId) })
      void qc.invalidateQueries({ queryKey: catalogKeys.products(storeId) })
      void qc.invalidateQueries({ queryKey: ['inventory-stock', storeId] })
      onClose()
    },
  })
  const submit = () => {
    if (c === null || Number.isNaN(c) || c < 0 || !isValidAmount(c, 4)) return setError('Escriba un costo válido.')
    setError(null)
    save.mutate()
  }

  return (
    <Dialog open onClose={onClose} busy={save.isPending} title="Cambiar costo" description={`${name} · a cuánto lo compró`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={save.isPending} icon={<Save className="size-4" />} data-testid="cost-save">Guardar costo</Button></>}>
      <div className="space-y-4">
        {(error || save.error) && <Alert tone="error">{error ?? toUserMessage(save.error)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          {presentations.length > 1 && (
            <SelectField label="Lo compró por" value={selected?.id ?? ''} onChange={(e) => {
              const next = presentations.find((p) => p.id === e.target.value)
              setPuId(e.target.value)
              if (perBase !== null && next) setCost(String(Math.round(perBase * Number(next.factor) * 100) / 100))
            }}>
              {presentations.map((p) => <option key={p.id} value={p.id}>{p.name}{p.is_base ? '' : ` (${formatQty(p.factor, 6)} ${baseSymbol})`}</option>)}
            </SelectField>
          )}
          <TextField label={`Costo por ${selected?.name.toLowerCase() ?? baseSymbol}`} required inputMode="decimal" value={cost}
            onChange={(e) => setCost(e.target.value)} autoFocus data-testid="cost-input" />
        </div>
        <TextField label="Motivo (opcional)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Ej.: el proveedor subió el precio" />
        <div className="grid grid-cols-2 gap-3 rounded-lg bg-mist p-3 text-sm">
          <div><p className="text-xs text-gray-500">Costo por {baseSymbol}</p><p className="font-semibold tabular">{perBase === null ? '—' : formatMoney(perBase, currency)}</p></div>
          <div>
            <p className="text-xs text-gray-500">Ganancia por {baseSymbol} (vende a {formatMoney(basePrice, currency)})</p>
            <p className={`font-semibold tabular ${gain !== null && gain < 0 ? 'text-red-700' : 'text-emerald-700'}`}>
              {gain === null ? '—' : `${gain < 0 ? 'pierde ' : ''}${formatMoney(Math.abs(gain), currency)}${perBase ? ` (${Math.round((gain / perBase) * 100)}%)` : ''}`}
            </p>
          </div>
        </div>
        <p className="text-xs text-gray-500">Las próximas compras y entradas con costo se promedian a partir de este costo. El cambio queda en la auditoría.</p>
      </div>
    </Dialog>
  )
}

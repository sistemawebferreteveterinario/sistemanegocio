import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { Save } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { SelectField, TextField } from '@/components/ui/Field'
import { useToast } from '@/components/ui/toastContext'
import { toUserMessage } from '@/lib/errors'
import { formatMoney, formatQty } from '@/lib/format'
import { isValidAmount, parseDecimal } from '@/lib/numbers'
import { addPresentation, updatePresentation, type PresentationRow, type UnitRow } from './catalog.service'
import { catalogKeys } from './hooks'
import { conversionFactor, pricePerBase } from './unitMath'
import { useScanHandler } from '@/features/scanner/scanContext'
import { beep } from '@/features/scanner/feedback'

interface Props {
  storeId: string
  productId: string
  baseUnit: UnitRow
  units: UnitRow[]
  existing: PresentationRow[]
  presentation: PresentationRow | null
  currency: string
  onClose: () => void
}

/** Alta de presentación o edición de nombre/precio/estado. La unidad y el factor no cambian una vez creada. */
export function PresentationDialog({ storeId, productId, baseUnit, units, existing, presentation, currency, onClose }: Props) {
  const toast = useToast()
  const qc = useQueryClient()
  const [unitId, setUnitId] = useState(presentation?.unit_id ?? '')
  const [name, setName] = useState(presentation?.name ?? '')
  const [factor, setFactor] = useState(presentation ? String(presentation.factor) : '')
  const [price, setPrice] = useState(presentation ? String(presentation.price) : '')
  const [fraction, setFraction] = useState(presentation?.allows_fraction ?? false)
  const [barcode, setBarcode] = useState(presentation?.barcode ?? '')
  // Lector de código de barras: el código va al campo «Código de barras», esté donde esté el cursor.
  useScanHandler(({ code }) => { setBarcode(code); beep('ok') })
  const [active, setActive] = useState(presentation?.active ?? true)
  const [error, setError] = useState<string | null>(null)

  const unit = units.find((u) => u.id === unitId)
  const conv = !presentation && unitId ? conversionFactor(units, unitId, baseUnit.id) : null
  const f = presentation ? presentation.factor : conv ?? parseDecimal(factor)
  const p = parseDecimal(price)

  const save = useSafeMutation({
    mutationFn: async () => {
      if (presentation) {
        await updatePresentation(presentation.id, { name, price: p as number, allows_fraction: fraction, barcode: barcode || null, active })
      } else {
        await addPresentation(storeId, productId, { unit_id: unitId, name, factor: f as number, price: p as number, allows_fraction: fraction, barcode: barcode || null })
      }
    },
    onSuccess: () => {
      toast.success(presentation ? 'Presentación actualizada.' : 'Presentación agregada.')
      void qc.invalidateQueries({ queryKey: catalogKeys.presentations(productId) })
      void qc.invalidateQueries({ queryKey: catalogKeys.prices(productId) })
      void qc.invalidateQueries({ queryKey: catalogKeys.products(storeId) })
      void qc.invalidateQueries({ queryKey: catalogKeys.product(storeId, productId) })
      onClose()
    },
  })

  const submit = () => {
    if (!presentation && !unitId) return setError('Seleccione la unidad.')
    if (name.trim().length < 1 || name.trim().length > 60) return setError('Escriba un nombre (máx. 60 caracteres).')
    if (existing.some((x) => x.id !== presentation?.id && x.name.toLowerCase() === name.trim().toLowerCase())) return setError('Ya existe una presentación con ese nombre.')
    if (f === null || Number.isNaN(f) || f <= 0) return setError(`Indique cuántos ${baseUnit.symbol} contiene la presentación.`)
    if (!isValidAmount(p, 2)) return setError('Precio no válido (número ≥ 0, máx. 2 decimales).')
    if (barcode.trim() && !/^[A-Za-z0-9-]{4,64}$/.test(barcode.trim())) return setError('Código de barras no válido.')
    setError(null)
    save.mutate()
  }

  return (
    <Dialog
      open
      onClose={onClose}
      busy={save.isPending}
      title={presentation ? `Editar «${presentation.name}»` : 'Nueva presentación'}
      description={`Inventario en ${baseUnit.name.toLowerCase()} (${baseUnit.symbol}).`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={submit} loading={save.isPending} icon={<Save className="size-4" />}>Guardar</Button>
        </>
      }
    >
      <div className="space-y-4">
        {(error || save.error) && <Alert tone="error">{error ?? toUserMessage(save.error)}</Alert>}
        {presentation ? (
          <p className="rounded-lg bg-mist px-3 py-2 text-sm">
            1 {presentation.name} = {formatQty(presentation.factor, 6)} {baseUnit.symbol}
            <span className="block text-xs text-gray-500">La equivalencia no se puede cambiar: desactive esta presentación y cree otra.</span>
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField label="Unidad" required value={unitId} onChange={(e) => {
              const u = units.find((x) => x.id === e.target.value)
              setUnitId(e.target.value)
              setFraction(false)
              if (!name && u) setName(u.name)
            }}>
              <option value="">Seleccione…</option>
              {units.filter((u) => u.active && u.id !== baseUnit.id).map((u) => <option key={u.id} value={u.id}>{u.name} ({u.symbol})</option>)}
            </SelectField>
            <TextField label={`Contiene (${baseUnit.symbol})`} inputMode="decimal" value={conv !== null ? String(conv) : factor} disabled={conv !== null}
              onChange={(e) => setFactor(e.target.value)} hint={conv !== null ? 'Definido por la equivalencia de unidades.' : 'Ej.: un saco de 50 lb → 50.'} />
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Nombre" required value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
          <TextField label="Precio de venta" required inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)}
            hint={f && p !== null && !Number.isNaN(p) && f > 0 ? `≈ ${formatMoney(pricePerBase(p, f), currency)} por ${baseUnit.symbol}` : undefined} />
        </div>
        <TextField label="Código de barras de la presentación" value={barcode} onChange={(e) => setBarcode(e.target.value)} maxLength={64} data-barcode-field="" hint="Ej.: el código del saco o de la caja. Escanéelo con el lector." />
        {(presentation ? units.find((u) => u.id === presentation.unit_id)?.allows_fraction : unit?.allows_fraction) && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-ink" checked={fraction} onChange={(e) => setFraction(e.target.checked)} />
            Admite cantidades fraccionadas
          </label>
        )}
        {presentation && !presentation.is_base && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-ink" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Presentación activa (disponible para vender)
          </label>
        )}
        {presentation && Number(price) !== Number(presentation.price) && (
          <Alert tone="info">El cambio de precio queda registrado en el historial con su usuario y fecha.</Alert>
        )}
      </div>
    </Dialog>
  )
}

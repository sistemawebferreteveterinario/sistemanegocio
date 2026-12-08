import { useEffect, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Globe, Info, RotateCcw, SearchX, WifiOff } from 'lucide-react'
import { Spinner } from '@/components/ui/Spinner'
import { Button } from '@/components/ui/Button'
import { ProductThumb } from './ProductThumb'
import type { AssistState, FilledField } from './useBarcodeAssist'

const FIELD_LABEL: Record<FilledField, string> = { name: 'nombre', description: 'descripción', image: 'foto' }
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`)

/** Aviso bajo el código de barras: ya registrado, datos encontrados en internet, o no encontrado. */
export function BarcodeAssist({ state, onApplyAll, onUndo, onRetry }: {
  state: AssistState
  onApplyAll: () => void
  onUndo: () => void
  onRetry: () => void
}) {
  if (state.kind === 'idle') return null
  const box = 'sm:col-span-2 flex items-start gap-3 rounded-xl border p-3 text-sm'
  switch (state.kind) {
    case 'checking':
    case 'searching':
      return (
        <div className={`${box} border-line bg-mist`} data-testid="barcode-assist" aria-live="polite">
          <Spinner className="mt-0.5 size-4" />
          <p>{state.kind === 'checking' ? 'Revisando si el producto ya está registrado…' : 'Buscando los datos del producto en internet…'}</p>
        </div>
      )
    case 'exists':
      return (
        <div className={`${box} border-amber-300 bg-amber-50`} data-testid="barcode-assist" role="alert">
          <ProductThumb url={state.imageUrl ?? undefined} name={state.name} className="size-14 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 font-semibold text-amber-900"><AlertTriangle className="size-4" aria-hidden="true" /> Este código ya está registrado</p>
            <p className="mt-0.5 text-amber-900">{state.name}{state.inactive ? ' (desactivado)' : ''}</p>
            <Link to={`/productos/${state.productId}`} className="mt-1 inline-block font-semibold text-ink underline">Abrir ese producto</Link>
          </div>
        </div>
      )
    case 'found': {
      const filled = state.filled.map((f) => FIELD_LABEL[f])
      return (
        <div className={`${box} border-emerald-300 bg-emerald-50`} data-testid="barcode-assist" aria-live="polite">
          <FileThumb file={state.product.image} name={state.product.name} />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="flex items-center gap-1.5 font-semibold text-emerald-900"><Globe className="size-4" aria-hidden="true" /> Encontrado en internet ({state.product.source})</p>
            <p className="text-emerald-900">{state.product.name}{state.product.brand ? ` · ${state.product.brand}` : ''}{state.product.quantity ? ` · ${state.product.quantity}` : ''}</p>
            {filled.length > 0 ? (
              <p className="flex items-center gap-1.5 text-emerald-900"><CheckCircle2 className="size-4 shrink-0" aria-hidden="true" /> Se llenó: {list(filled)}. Revíselo antes de guardar.</p>
            ) : (
              <p className="flex items-center gap-1.5 text-gray-700"><Info className="size-4 shrink-0" aria-hidden="true" /> Sus campos ya tenían datos; no se cambiaron.</p>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              {filled.length > 0
                ? <Button type="button" size="sm" variant="secondary" icon={<RotateCcw className="size-4" />} onClick={onUndo}>Deshacer</Button>
                : <Button type="button" size="sm" variant="secondary" onClick={onApplyAll}>Usar estos datos</Button>}
            </div>
          </div>
        </div>
      )
    }
    case 'notfound':
      return (
        <div className={`${box} border-line bg-mist`} data-testid="barcode-assist" aria-live="polite">
          <SearchX className="mt-0.5 size-4 shrink-0 text-gray-500" aria-hidden="true" />
          <p>No se encontró en internet. Escriba los datos del producto; desde que lo guarde, el sistema ya lo reconocerá siempre.</p>
        </div>
      )
    case 'offline':
      return (
        <div className={`${box} border-line bg-mist`} data-testid="barcode-assist">
          <WifiOff className="mt-0.5 size-4 shrink-0 text-gray-500" aria-hidden="true" />
          <p>Sin internet no se pueden buscar los datos del producto. Escríbalos a mano.</p>
        </div>
      )
    case 'error':
      return (
        <div className={`${box} border-red-200 bg-red-50`} data-testid="barcode-assist" role="alert">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-600" aria-hidden="true" />
          <div className="flex-1">
            <p className="text-red-800">{state.message}</p>
            <button type="button" className="mt-1 font-semibold underline" onClick={onRetry}>Intentar de nuevo</button>
          </div>
        </div>
      )
  }
}

function FileThumb({ file, name }: { file: File | null; name: string }) {
  const url = useMemo(() => (file ? URL.createObjectURL(file) : undefined), [file])
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  return <ProductThumb url={url} name={name} className="size-14 shrink-0" />
}

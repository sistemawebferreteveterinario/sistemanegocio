import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Barcode, PackagePlus, ScanLine } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { Spinner } from '@/components/ui/Spinner'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { formatMoney, formatQty } from '@/lib/format'
import { MAX_GAP_MS, ScanDetector } from '@/lib/scanner'
import { lookupCode } from '@/features/pos/pos.service'
import { productImageUrl } from '@/features/catalog/catalog.service'
import { beep } from './feedback'
import { ScannerContext, type ScanEvent, type ScanHandler } from './scanContext'

type Editable = HTMLInputElement | HTMLTextAreaElement

const isEditable = (t: EventTarget | null): t is Editable =>
  (t instanceof HTMLInputElement && !['checkbox', 'radio', 'button', 'submit', 'file', 'range', 'color'].includes(t.type)) || t instanceof HTMLTextAreaElement

/** Campo marcado para recibir códigos (formulario de producto, presentación). */
const isBarcodeField = (t: EventTarget | null): t is Editable => isEditable(t) && t.dataset.barcodeField !== undefined

/** Campos que guardan solos al recibir el código (lista de productos). */
const commitAfterScan = (el: Editable) => {
  if (el.dataset.barcodeCommit !== undefined) setTimeout(() => el.blur(), 0)
}

/** Cambia el valor de un campo controlado por React y avisa del cambio. */
function setFieldValue(el: Editable, value: string) {
  if (el.value === value) return
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

/**
 * Escucha el lector de código de barras en toda la aplicación.
 * - El lector «teclea» el código muy rápido y termina con Enter.
 * - Lo que alcanzó a escribirse en el campo con el cursor se deshace, y ese
 *   Enter no envía formularios ni confirma cobros.
 * - La pantalla abierta (venta, compra) decide qué hacer con el código; si
 *   ninguna lo toma, se muestra la ficha rápida del producto.
 */
export function ScannerProvider({ children }: { children: ReactNode }) {
  const toast = useToast()
  const handlers = useRef<Array<{ current: ScanHandler }>>([])
  const [lookup, setLookup] = useState<string | null>(null)
  const lookupOpen = useRef(false)
  useEffect(() => { lookupOpen.current = lookup !== null }, [lookup])

  // Qué hacer con un código leído (lo usan el lector USB, la cámara y el teléfono conectado).
  const deliver = useRef<(ev: ScanEvent) => void>(() => {})
  useEffect(() => { deliver.current = (ev: ScanEvent) => {
    const handler = handlers.current[handlers.current.length - 1]
    if (handler && handler.current(ev) !== false) return
    if (lookupOpen.current) { setLookup(ev.code); return } // nueva lectura reemplaza la ficha abierta
    if (document.querySelector('dialog[open]')) {
      beep('warn')
      toast.info(`Código ${ev.code} leído. Cierre esta ventana para consultar el producto.`)
      return
    }
    setLookup(ev.code)
  } }, [toast])

  const api = useMemo(() => ({
    register: (h: { current: ScanHandler }) => {
      handlers.current.push(h)
      return () => { handlers.current = handlers.current.filter((x) => x !== h) }
    },
    handled: () => handlers.current.length > 0,
    inject: (code: string, field?: Editable | null) => {
      const c = code.trim()
      if (!c) return
      if (field && isBarcodeField(field) && field.isConnected) {
        setFieldValue(field, c)
        beep('ok')
        commitAfterScan(field)
        return
      }
      deliver.current({ code: c, field: field && field.isConnected && isEditable(field) ? field : null, before: '' })
    },
  }), [])

  useEffect(() => {
    const det = new ScanDetector()
    let snap: { el: Editable; value: string } | null = null
    let last = -Infinity

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.repeat) { det.reset(); return }
      const now = performance.now()
      if (e.key.length === 1) {
        // Primera tecla de una posible lectura: se guarda cómo estaba el campo.
        if (det.length === 0 || now - last > MAX_GAP_MS) snap = isEditable(e.target) ? { el: e.target, value: e.target.value } : null
        last = now
      }
      const scan = det.feed(e.key, now)
      if (!scan) return

      // Fue un escaneo: este Enter/Tab no debe hacer nada más.
      e.preventDefault()
      e.stopPropagation()
      const target = e.target

      if (isBarcodeField(target)) {
        setFieldValue(target, scan.code)
        beep('ok')
        commitAfterScan(target)
        return
      }
      const before = snap && snap.el === target ? snap.value : ''
      if (snap) setFieldValue(snap.el, snap.value)
      deliver.current({ code: scan.code, field: isEditable(target) ? target : null, before })
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  return (
    <ScannerContext.Provider value={api}>
      {children}
      {lookup !== null && <ScanLookupDialog key={lookup} code={lookup} onClose={() => setLookup(null)} />}
    </ScannerContext.Provider>
  )
}

/** Ficha rápida: lo que el lector leyó fuera del punto de venta. */
function ScanLookupDialog({ code, onClose }: { code: string; onClose: () => void }) {
  const store = useStore()
  const { can } = useAuth()
  const navigate = useNavigate()
  const q = useQuery({ queryKey: ['scan-lookup', store.store_id, code], queryFn: () => lookupCode(store.store_id, code), staleTime: 0, gcTime: 0, retry: 1 })
  const sym = store.currency_symbol
  const r = q.data
  const imagePath = r?.status === 'found' ? r.product.imagePath : null
  const img = useQuery({ queryKey: ['product-image', imagePath], queryFn: () => productImageUrl(imagePath as string), enabled: !!imagePath, staleTime: 50 * 60_000 })

  useEffect(() => {
    if (r) beep(r.status === 'found' ? 'ok' : 'error')
  }, [r])

  const go = (to: string, state?: unknown) => { onClose(); navigate(to, state ? { state } : undefined) }

  return (
    <Dialog open onClose={onClose} size="sm" title={<span className="inline-flex items-center gap-2"><ScanLine className="size-5" aria-hidden="true" /> Código leído</span>}
      description={<span className="inline-flex items-center gap-1.5 font-mono"><Barcode className="size-4" aria-hidden="true" />{code}</span>}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Cerrar</Button>
          {r?.status === 'found' && can('sales.create') && <Button variant="secondary" onClick={() => go('/pos', { scanCode: code })} data-testid="scan-go-sell">Ir a vender</Button>}
          {r?.status === 'found' && <Button onClick={() => go(`/productos/${r.product.id}`)}>Ver ficha</Button>}
          {r?.status === 'inactive' && <Button onClick={() => go(`/productos/${r.match.productId}`)}>Ver ficha</Button>}
          {r?.status === 'missing' && can('products.manage') && (
            <Button icon={<PackagePlus className="size-4" />} onClick={() => go(`/productos/nuevo?barcode=${encodeURIComponent(code)}`)}>Registrar producto</Button>
          )}
        </>
      )}>
      <div>
        {q.isLoading ? <div className="flex items-center gap-2 py-6 text-sm text-gray-600"><Spinner className="size-4" /> Buscando…</div>
          : q.error ? <Alert tone="error">{toUserMessage(q.error)}</Alert>
          : r?.status === 'missing' ? (
            <Alert tone="warning" title="Este código no está registrado">
              Ningún producto tiene este código de barras.{can('products.manage') ? ' Puede registrarlo ahora como producto nuevo o agregarlo a un producto existente desde su ficha («Editar» o «Presentaciones»).' : ' Pida a un administrador que lo registre.'}
            </Alert>
          ) : r?.status === 'inactive' ? (
            <Alert tone="warning" title="Producto desactivado">«{r.match.productName}» tiene este código, pero está desactivado y no se puede vender.</Alert>
          ) : r?.status === 'found' ? (
            <div className="space-y-3">
              {img.data && <img src={img.data} alt={r.product.name} className="mx-auto max-h-48 w-full rounded-lg bg-mist object-contain" />}
              <div>
                <p className="text-lg font-semibold leading-tight">{r.product.name}</p>
                <p className="text-sm text-gray-500">{r.product.sku}{r.product.categoryName ? ` · ${r.product.categoryName}` : ''}</p>
              </div>
              {r.product.trackInventory && (
                <p className="text-sm">Existencia: <span className={r.product.stock > 0 ? 'font-semibold' : 'font-semibold text-red-600'}>{formatQty(r.product.stock)} {r.product.baseSymbol}</span></p>
              )}
              <ul className="divide-y divide-line rounded-lg border border-line">
                {r.product.presentations.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span className="flex items-center gap-2">
                      {p.name}
                      {p.id === r.presentationId && <Badge tone="brand">Este código</Badge>}
                    </span>
                    <span className="font-semibold tabular">{formatMoney(p.price, sym)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
      </div>
    </Dialog>
  )
}

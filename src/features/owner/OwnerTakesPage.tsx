import { useDeferredValue, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { HandCoins, Package, Trash2, Undo2 } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { Dialog } from '@/components/ui/Dialog'
import { SelectField, TextField } from '@/components/ui/Field'
import { useToast } from '@/components/ui/toastContext'
import { useStore } from '@/features/auth/useAuth'
import { searchPosProducts, type PosProduct } from '@/features/pos/pos.service'
import { offlineStoreId } from '@/desktop/offlineContext'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney, formatQty } from '@/lib/format'
import { isValidAmount, newOpId, parseDecimal } from '@/lib/numbers'
import { cn } from '@/lib/cn'
import {
  fetchAvgCosts, fetchOwnerOverview, ownerKey, ownerPay, ownerTakeProducts, ownerVoidPayment, ownerVoidTake, type OwnerPayment, type OwnerTake,
} from './owner.service'

type DialogState =
  | { kind: 'take' }
  | { kind: 'pay'; debt: number }
  | { kind: 'void-take'; take: OwnerTake }
  | { kind: 'void-pay'; payment: OwnerPayment }
  | null

function useRefresh() {
  const qc = useQueryClient()
  const store = useStore()
  return () => {
    void qc.invalidateQueries({ queryKey: ownerKey(store.store_id) })
    void qc.invalidateQueries({ queryKey: ['dashboard'] })
    void qc.invalidateQueries({ queryKey: ['withdrawals'] })
    void qc.invalidateQueries({ queryKey: ['products'] })
    void qc.invalidateQueries({ queryKey: ['inventory'] })
  }
}

/**
 * Lo del dueño: lo que se lleva de la tienda (a costo, baja inventario) y
 * los abonos, que se restan de la ganancia general del día en que abona.
 */
export function OwnerTakesPage() {
  const store = useStore()
  const sym = store.currency_symbol
  const offline = !!offlineStoreId()
  const [dialog, setDialog] = useState<DialogState>(null)
  const q = useQuery({ queryKey: ownerKey(store.store_id), queryFn: () => fetchOwnerOverview(store.store_id), enabled: !offline })
  const d = q.data

  return (
    <div>
      <PageHeader title="Lo del dueño" description="Anote lo que se lleva de la tienda: se le anota a costo y baja del inventario. Abone cuando quiera: cada abono se resta de la ganancia general de ese día."
        actions={d && (
          <div className="flex flex-wrap gap-2">
            <Button icon={<Package className="size-4" />} onClick={() => setDialog({ kind: 'take' })} disabled={offline} data-testid="owner-take">Anotar lo que me llevo</Button>
            <Button variant="secondary" icon={<HandCoins className="size-4" />} onClick={() => setDialog({ kind: 'pay', debt: d.debt })} disabled={offline || d.debt <= 0} data-testid="owner-pay">Abonar</Button>
          </div>
        )} />
      {offline && <Alert tone="info">Para anotar se necesita internet.</Alert>}
      {q.isLoading && <Spinner className="m-6" />}
      {q.error && <Alert tone="error">{toUserMessage(q.error)}</Alert>}
      {d && (
        <div className="space-y-4">
          <dl className="grid gap-3 sm:grid-cols-3" data-testid="owner-totals">
            <Stat dark label="Debe" value={formatMoney(d.debt, sym)} hint="Lo llevado menos lo abonado" />
            <Stat label="Llevado (a costo)" value={formatMoney(d.taken, sym)} />
            <Stat label="Abonado" value={formatMoney(d.paid, sym)} hint="Restado de la ganancia" />
          </dl>
          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <p className="border-b border-line px-4 py-3 font-semibold">Lo que se llevó</p>
              {d.takes.length === 0 ? <p className="px-4 py-6 text-center text-sm text-gray-500">Nada anotado.</p> : (
                <ul className="divide-y divide-line text-sm" data-testid="owner-takes">
                  {d.takes.map((t) => (
                    <li key={t.id} className={cn('flex items-center justify-between gap-3 px-4 py-2', t.voided && 'text-gray-400')}>
                      <span className="min-w-0">
                        <span className={cn('font-medium', t.voided && 'line-through')}>{formatQty(t.quantity)} {t.unit_name} · {t.product_name}</span>
                        {t.voided && <> <Badge tone="neutral">Anulado</Badge></>}
                        <span className="block text-xs text-gray-500">{formatDateTime(t.at, store.timezone)} · a costo{t.void_reason ? ` · ${t.void_reason}` : ''}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <span className={cn('font-semibold tabular', t.voided && 'line-through')}>{formatMoney(t.amount, sym)}</span>
                        {!t.voided && <Button size="sm" variant="ghost" icon={<Undo2 className="size-4" />} onClick={() => setDialog({ kind: 'void-take', take: t })} disabled={offline} data-testid="owner-void-take">Anular</Button>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card>
              <p className="border-b border-line px-4 py-3 font-semibold">Abonos</p>
              {d.payments.length === 0 ? <p className="px-4 py-6 text-center text-sm text-gray-500">Sin abonos.</p> : (
                <ul className="divide-y divide-line text-sm" data-testid="owner-payments">
                  {d.payments.map((p) => (
                    <li key={p.id} className={cn('flex items-center justify-between gap-3 px-4 py-2', p.voided && 'text-gray-400')}>
                      <span className="min-w-0">
                        <span className={cn('font-medium', p.voided && 'line-through')}>Abono de la ganancia</span>
                        {p.voided && <> <Badge tone="neutral">Anulado</Badge></>}
                        <span className="block text-xs text-gray-500">{formatDateTime(p.at, store.timezone)}{p.notes ? ` · ${p.notes}` : ''}{p.void_reason ? ` · ${p.void_reason}` : ''}</span>
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <span className={cn('font-semibold tabular', p.voided && 'line-through')}>{formatMoney(p.amount, sym)}</span>
                        {!p.voided && <Button size="sm" variant="ghost" icon={<Undo2 className="size-4" />} onClick={() => setDialog({ kind: 'void-pay', payment: p })} disabled={offline} data-testid="owner-void-pay">Anular</Button>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}
      {dialog?.kind === 'take' && <TakeDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === 'pay' && <PayDialog debt={dialog.debt} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'void-take' && <VoidDialog title="Anular lo llevado" what={`${formatQty(dialog.take.quantity)} ${dialog.take.unit_name} · ${dialog.take.product_name} (${formatMoney(dialog.take.amount, sym)})`}
        explain="El producto vuelve al inventario y deja de deberse." run={(r) => ownerVoidTake(store.store_id, dialog.take.id, r)} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'void-pay' && <VoidDialog title="Anular abono" what={`Abono de ${formatMoney(dialog.payment.amount, sym)}`}
        explain="Vuelve a deberse y ya no se resta de la ganancia." run={(r) => ownerVoidPayment(store.store_id, dialog.payment.id, r)} onClose={() => setDialog(null)} />}
    </div>
  )
}

function Stat({ label, value, hint, dark }: { label: string; value: string; hint?: string; dark?: boolean }) {
  return (
    <div className={cn('rounded-lg border px-4 py-3', dark ? 'border-ink bg-ink text-white' : 'border-line bg-white')}>
      <dt className={cn('text-xs', dark ? 'text-white/70' : 'text-gray-500')}>{label}</dt>
      <dd className="text-xl font-bold tabular">{value}</dd>
      {hint && <dd className={cn('text-xs', dark ? 'text-white/70' : 'text-gray-500')}>{hint}</dd>}
    </div>
  )
}

type Line = { product: PosProduct; unitId: string; qty: string }

function TakeDialog({ onClose }: { onClose: () => void }) {
  const store = useStore()
  const toast = useToast()
  const refresh = useRefresh()
  const sym = store.currency_symbol
  const [search, setSearch] = useState('')
  const deferred = useDeferredValue(search)
  const [lines, setLines] = useState<Line[]>([])
  const [opId] = useState(newOpId)
  const [error, setError] = useState<string | null>(null)
  const results = useQuery({ queryKey: ['owner-products', store.store_id, deferred], queryFn: () => searchPosProducts(store.store_id, deferred), enabled: deferred.trim().length > 0 })
  const ids = [...new Set(lines.map((l) => l.product.id))].sort()
  const costs = useQuery({ queryKey: ['owner-costs', store.store_id, ids], queryFn: () => fetchAvgCosts(store.store_id, ids), enabled: ids.length > 0 })
  const priced = lines.map((l) => {
    const u = l.product.presentations.find((p) => p.id === l.unitId)!
    const q = parseDecimal(l.qty)
    const cost = costs.data?.[l.product.id]
    const ok = q !== null && !Number.isNaN(q)
    return { ...l, unit: u, q, cost, total: ok && cost !== undefined ? Math.round(q * u.factor * cost * 100) / 100 : 0 }
  })
  const total = priced.reduce((a, l) => a + l.total, 0)
  const m = useSafeMutation({
    mutationFn: () => ownerTakeProducts(store.store_id, opId, priced.map((l) => ({ product_unit_id: l.unitId, quantity: l.q as number }))),
    onSuccess: (r) => {
      refresh()
      const t = Number((r as { total?: number } | null)?.total ?? total)
      toast.success(`Anotado a costo: ${formatMoney(t, sym)}. Abónelo cuando quiera.`)
      onClose()
    },
  })
  const add = (p: PosProduct) => {
    const base = p.presentations.find((x) => x.isBase) ?? p.presentations[0]!
    setLines((ls) => [...ls, { product: p, unitId: base.id, qty: '1' }])
    setSearch('')
  }
  const submit = () => {
    if (priced.length === 0) return setError('Busque y elija el producto.')
    if (priced.some((l) => l.q === null || Number.isNaN(l.q) || !(l.q > 0))) return setError('Revise las cantidades.')
    if (priced.some((l) => !l.unit.allowsFraction && l.q !== Math.trunc(l.q as number))) return setError('Esa presentación no admite cantidades con decimales.')
    const noCost = priced.find((l) => l.cost !== undefined && l.cost <= 0)
    if (noCost) return setError(`«${noCost.product.name}» no tiene costo. Póngale el costo primero en Productos.`)
    setError(null); m.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={m.isPending} size="lg" title="Anotar lo que me llevo"
      description="Se anota a costo (lo que le costó al negocio) y baja del inventario. No es una venta: no entra dinero a la caja."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={m.isPending} data-testid="owner-take-save">Anotar {formatMoney(total, sym)}</Button></>}>
      <div className="space-y-4">
        {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
        <TextField label="Buscar producto" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nombre o código" autoFocus data-testid="owner-product-search" />
        {deferred.trim() && (
          <div className="max-h-48 overflow-y-auto rounded-lg border border-line">
            {results.isLoading ? <Spinner className="m-3" /> : (results.data ?? []).length === 0 ? <p className="p-3 text-sm text-gray-500">Sin resultados.</p> : (
              <ul className="divide-y divide-line text-sm">
                {(results.data ?? []).map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => add(p)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-mist" data-testid="owner-product-result">
                      <span className="min-w-0 truncate font-medium">{p.name}</span>
                      {p.trackInventory && <span className="shrink-0 text-gray-500">{formatQty(p.stock)} {p.baseSymbol}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {priced.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line" data-testid="owner-take-lines">
            {priced.map((l, i) => (
              <li key={i} className="flex flex-wrap items-end gap-2 px-3 py-2">
                <p className="w-full text-sm font-semibold">{l.product.name}
                  <span className="ml-2 text-xs font-normal text-gray-500">{l.cost === undefined ? 'Buscando costo…' : l.cost > 0 ? `Costo ${formatMoney(l.cost, sym)} por ${l.product.baseSymbol}` : 'Sin costo'}</span>
                </p>
                <TextField label="Cantidad" className="w-24" inputMode="decimal" value={l.qty} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
                {l.product.presentations.length > 1 && (
                  <SelectField label="Presentación" className="w-40" value={l.unitId} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, unitId: e.target.value } : x)))}>
                    {l.product.presentations.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </SelectField>
                )}
                <span className="ml-auto pb-2 tabular font-semibold">{formatMoney(l.total, sym)}</span>
                <Button size="sm" variant="ghost" icon={<Trash2 className="size-4" />} aria-label="Quitar" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  )
}

function PayDialog({ debt, onClose }: { debt: number; onClose: () => void }) {
  const store = useStore()
  const toast = useToast()
  const refresh = useRefresh()
  const sym = store.currency_symbol
  const [amount, setAmount] = useState(debt.toFixed(2))
  const [notes, setNotes] = useState('')
  const [opId] = useState(newOpId)
  const [error, setError] = useState<string | null>(null)
  const a = parseDecimal(amount)
  const m = useSafeMutation({
    mutationFn: () => ownerPay(store.store_id, opId, a as number, notes),
    onSuccess: () => { refresh(); toast.success(`Abono de ${formatMoney(a ?? 0, sym)} registrado. Se restó de la ganancia de hoy.`); onClose() },
  })
  const submit = () => {
    if (a === null || Number.isNaN(a) || !(a > 0) || !isValidAmount(a, 2)) return setError('Indique un monto válido.')
    if (a > debt) return setError(`No puede abonar más de lo que debe (${formatMoney(debt, sym)}).`)
    setError(null); m.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={m.isPending} title="Abonar de la ganancia"
      description={`Debe ${formatMoney(debt, sym)}. El abono se resta de la ganancia general de hoy. No saca dinero de la caja.`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={m.isPending} data-testid="owner-pay-save">Abonar</Button></>}>
      <div className="space-y-4">
        {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
        <TextField label="Monto" required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus data-testid="owner-pay-amount" />
        <TextField label="Nota (opcional)" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={300} placeholder="Ej.: de la ganancia de la semana" />
      </div>
    </Dialog>
  )
}

function VoidDialog({ title, what, explain, run, onClose }: { title: string; what: string; explain: string; run: (reason: string) => Promise<unknown>; onClose: () => void }) {
  const toast = useToast()
  const refresh = useRefresh()
  const [reason, setReason] = useState('')
  const m = useSafeMutation({
    mutationFn: () => run(reason),
    onSuccess: () => { refresh(); toast.success('Anulado.'); onClose() },
  })
  return (
    <Dialog open onClose={onClose} busy={m.isPending} size="sm" title={title} description={explain}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="danger" onClick={() => m.mutate()} loading={m.isPending} data-testid="owner-void-confirm">Anular</Button></>}>
      <div className="space-y-4">
        {m.error && <Alert tone="error">{toUserMessage(m.error)}</Alert>}
        <p className="font-medium">{what}</p>
        <TextField label="Motivo (opcional)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
      </div>
    </Dialog>
  )
}

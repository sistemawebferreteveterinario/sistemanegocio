import { useState } from 'react'
import { Link } from 'react-router-dom'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, ChevronLeft, ChevronRight, ClipboardCheck, ExternalLink, MonitorSmartphone } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { Dialog } from '@/components/ui/Dialog'
import { SelectField, TextAreaField } from '@/components/ui/Field'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { issueText } from '@/desktop/issues'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney } from '@/lib/format'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { cn } from '@/lib/cn'
import {
  KIND_LABEL, OFFLINE_KINDS, fetchOfflineOps, opTitle, rejectedAdvice, reviewOfflineOp,
  type OfflineKind, type OfflineOpRow, type ReviewState,
} from './offlineReview.service'

const PAGE_SIZE = 20
const TABS: Array<{ key: ReviewState; label: string }> = [
  { key: 'pending', label: 'Por revisar' },
  { key: 'reviewed', label: 'Revisadas' },
  { key: 'all', label: 'Todo lo recibido' },
]

function StatusBadge({ r }: { r: OfflineOpRow }) {
  if (r.status === 'applied') return <Badge tone="success">Aplicada</Badge>
  if (r.status === 'rejected') return <Badge tone="danger">Rechazada</Badge>
  return <Badge tone="warning">Revisar</Badge>
}

/** Enlaces a lo que quedó en la nube, si la persona puede abrirlo. */
function Links({ r }: { r: OfflineOpRow }) {
  const { can } = useAuth()
  const links: Array<[string, string]> = []
  if (r.sale_id && can({ anyOf: ['sales.view_all', 'sales.create'] })) links.push(['Ver venta', `/ventas/${r.sale_id}`])
  if (r.kind === 'payment' && r.result_id && can('customers.view')) links.push(['Ver recibo', `/recibo/${r.result_id}`])
  if (r.kind !== 'payment' && r.kind !== 'sale' && r.result_id && can('cash.manage')) links.push(['Ver caja', `/caja/${r.result_id}`])
  if (r.customer_id && can('customers.view')) links.push(['Ver cliente', `/clientes/${r.customer_id}`])
  if (links.length === 0) return null
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      {links.map(([label, to]) => (
        <Link key={to} to={to} className="inline-flex items-center gap-1 text-sm font-medium text-graphite underline-offset-2 hover:underline">
          {label} <ExternalLink className="size-3.5" aria-hidden="true" />
        </Link>
      ))}
    </div>
  )
}

function OpCard({ r, currency, timeZone, canReview, onReview }: { r: OfflineOpRow; currency: string; timeZone: string; canReview: boolean; onReview: () => void }) {
  const advice = rejectedAdvice(r)
  return (
    <li className="p-4 sm:p-5" data-testid="review-op">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge r={r} />
            <h3 className="font-semibold text-ink">{opTitle(r)}{r.invoice_code ? ` ${r.invoice_code}` : ''}</h3>
            {r.reviewed_at && <Badge tone="neutral"><CheckCircle2 className="size-3" /> Revisada</Badge>}
          </div>
          <p className="mt-1 text-sm text-gray-500">
            {formatDateTime(r.occurred_at, timeZone)} · {r.seller_name ?? 'Usuario'} · <MonitorSmartphone className="inline size-3.5 -translate-y-px" aria-hidden="true" /> {r.device_name ?? 'Equipo'}
            {r.register_name ? ` · ${r.register_name}` : ''}
            {r.customer_name ? ` · ${r.customer_name}` : ''}
          </p>
        </div>
        {r.amount !== null && <p className="text-lg font-semibold tabular text-ink">{formatMoney(r.amount, currency)}</p>}
      </div>

      {(r.issues.length > 0 || r.error) && (
        <ul className="mt-3 space-y-1.5 rounded-lg bg-mist px-3 py-2.5 text-sm text-graphite">
          {r.error && <li className="text-red-700">No se registró: {r.error}</li>}
          {r.issues.map((i, n) => <li key={n}>• {issueText(i, currency)}</li>)}
        </ul>
      )}
      {advice && !r.reviewed_at && <p className="mt-2 text-sm text-gray-600"><strong className="font-semibold">Qué hacer:</strong> {advice}</p>}
      {r.notes && <p className="mt-2 text-sm text-gray-500">Nota del equipo: {r.notes}</p>}

      {r.reviewed_at && (
        <p className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800" data-testid="review-note">
          Revisada por {r.reviewed_by_name ?? 'Usuario'} el {formatDateTime(r.reviewed_at, timeZone)}: «{r.review_note}»
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <Links r={r} />
          <p className="text-xs text-gray-400">Recibida {formatDateTime(r.received_at, timeZone)}{r.synced_by_name ? ` · enviada en la sesión de ${r.synced_by_name}` : ''}</p>
        </div>
        {canReview && r.status !== 'applied' && !r.reviewed_at && (
          <Button variant="dark" size="sm" onClick={onReview} icon={<ClipboardCheck className="size-4" />}>Marcar como revisada</Button>
        )}
      </div>
    </li>
  )
}

function ReviewDialog({ r, storeId, onClose }: { r: OfflineOpRow; storeId: string; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const m = useSafeMutation({
    mutationFn: () => reviewOfflineOp(storeId, r.id, note),
    onSuccess: () => {
      toast.success('Marcada como revisada.')
      void qc.invalidateQueries({ queryKey: ['offline-review'] })
      void qc.invalidateQueries({ queryKey: ['offline-review-count'] })
      onClose()
    },
  })
  const submit = () => {
    if (note.trim().length < 3) return setError('Escriba qué se hizo o por qué está bien.')
    setError(null)
    m.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={m.isPending} title="Marcar como revisada" description={`${opTitle(r)}${r.invoice_code ? ` ${r.invoice_code}` : ''} · ${r.seller_name ?? ''}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="dark" onClick={submit} loading={m.isPending} icon={<ClipboardCheck className="size-4" />}>Marcar como revisada</Button></>}>
      <div className="space-y-4">
        {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
        <p className="text-sm text-gray-600">
          Esto no cambia la operación: solo deja constancia de que alguien la revisó. Si hay que corregir algo (anular, ajustar existencia, registrar el abono), hágalo antes en su pantalla.
        </p>
        <TextAreaField label="¿Qué se hizo o por qué está bien?" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} autoFocus
          placeholder="Ej.: Se contó la gaveta y cuadra. / Abono registrado a mano, recibo R-000123." />
      </div>
    </Dialog>
  )
}

export function OfflineReviewPage() {
  const store = useStore()
  const { can } = useAuth()
  const [state, setState] = useState<ReviewState>('pending')
  const [kind, setKind] = useState<OfflineKind | ''>('')
  const [page, setPage] = useState(0)
  const [reviewing, setReviewing] = useState<OfflineOpRow | null>(null)
  const filters = { state, kind, page, pageSize: PAGE_SIZE }
  const q = useQuery({
    queryKey: ['offline-review', store.store_id, filters],
    queryFn: () => fetchOfflineOps(store.store_id, filters),
    placeholderData: keepPreviousData,
  })
  const total = q.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const canReview = can('offline.review')

  return (
    <>
      <PageHeader title="Revisión de lo hecho sin internet"
        description="Lo que llegó de los equipos con algo que no cuadraba. Corrija lo necesario en su pantalla y luego márquelo como revisado." />
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div role="tablist" aria-label="Estado" className="inline-flex rounded-xl border border-line bg-white p-1">
          {TABS.map((t) => (
            <button key={t.key} role="tab" type="button" aria-selected={state === t.key} onClick={() => { setState(t.key); setPage(0) }}
              className={cn('rounded-lg px-3 py-1.5 text-sm font-medium transition', state === t.key ? 'bg-ink text-white' : 'text-graphite hover:bg-mist')}>
              {t.label}{t.key === 'pending' && q.data ? ` (${q.data.pending})` : ''}
            </button>
          ))}
        </div>
        <div className="w-full sm:w-56">
          <SelectField label="Tipo" value={kind} onChange={(e) => { setKind(e.target.value as OfflineKind | ''); setPage(0) }}>
            <option value="">Todos</option>
            {OFFLINE_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </SelectField>
        </div>
      </div>
      {!canReview && <Alert tone="info" className="mb-4">Puede ver esta lista, pero marcar como revisado requiere el permiso «Revisar lo hecho sin internet».</Alert>}
      <Card>
        {q.isLoading ? <Spinner className="m-6" /> : q.error ? <Alert tone="error" className="m-4">{toUserMessage(q.error)}</Alert> : total === 0 ? (
          <EmptyState icon={CheckCircle2} title={state === 'pending' ? 'Nada por revisar' : 'Sin registros'}
            description={state === 'pending' ? 'Todo lo que llegó de los equipos cuadró o ya fue revisado.' : 'No hay operaciones con estos filtros.'} />
        ) : (
          <>
            <ul className="divide-y divide-line" data-testid="review-list">
              {q.data?.rows.map((r) => (
                <OpCard key={r.id} r={r} currency={store.currency_symbol} timeZone={store.timezone} canReview={canReview} onReview={() => setReviewing(r)} />
              ))}
            </ul>
            {pages > 1 && (
              <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm text-gray-500">
                <span>{total} en total</span>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)} aria-label="Anterior"><ChevronLeft className="size-4" /></Button>
                  <span className="tabular">{page + 1} / {pages}</span>
                  <Button variant="secondary" size="sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Siguiente"><ChevronRight className="size-4" /></Button>
                </div>
              </div>
            )}
          </>
        )}
      </Card>
      {reviewing && <ReviewDialog r={reviewing} storeId={store.store_id} onClose={() => setReviewing(null)} />}
    </>
  )
}

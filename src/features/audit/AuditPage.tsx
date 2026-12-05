import { useDeferredValue, useState } from 'react'
import { Link } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, ScrollText, Search } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { Dialog } from '@/components/ui/Dialog'
import { SelectField, TextField } from '@/components/ui/Field'
import { useStore } from '@/features/auth/useAuth'
import { todayIn } from '@/features/customers/shared'
import { RangeFilter, type DateRange } from '@/features/reports/components'
import { rangeFor } from '@/features/reports/range'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime } from '@/lib/format'
import { fetchAuditLog, type AuditRow } from './audit.service'
import { actionLabel, detailRows, ENTITY_LABEL, entityLink } from './labels'

const PAGE_SIZE = 30

export function AuditPage() {
  const store = useStore()
  const today = todayIn(store.timezone)
  const [range, setRange] = useState<DateRange>({ key: 'week', ...rangeFor('week', today) })
  const [userId, setUserId] = useState('')
  const [entity, setEntity] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const [open, setOpen] = useState<AuditRow | null>(null)
  const deferred = useDeferredValue(search)
  const filters = { from: range.from, to: range.to, userId, entity, search: deferred, page, pageSize: PAGE_SIZE }
  const q = useQuery({ queryKey: ['audit', store.store_id, filters], queryFn: () => fetchAuditLog(store.store_id, filters), placeholderData: keepPreviousData })
  const total = q.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const reset = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(0) }

  return (
    <>
      <PageHeader title="Auditoría" description="Quién hizo qué y cuándo. Los registros no se pueden modificar ni borrar." />
      <div className="mb-4"><RangeFilter value={range} today={today} onChange={reset(setRange)} /></div>
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-3">
        <SelectField label="Usuario" value={userId} onChange={(e) => reset(setUserId)(e.target.value)}>
          <option value="">Todos</option>
          {q.data?.users.map((u) => <option key={u.id} value={u.id}>{u.name ?? 'Usuario'}</option>)}
        </SelectField>
        <SelectField label="Módulo" value={entity} onChange={(e) => reset(setEntity)(e.target.value)}>
          <option value="">Todos</option>
          {Object.entries(ENTITY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </SelectField>
        <div className="relative">
          <TextField label="Buscar" type="search" value={search} onChange={(e) => reset(setSearch)(e.target.value)} placeholder="Motivo, código, dato…" className="pl-9" maxLength={100} />
          <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-gray-400" aria-hidden="true" />
        </div>
      </Card>
      <Card>
        {q.isLoading ? <Spinner className="m-6" /> : q.error ? <Alert tone="error" className="m-4">{toUserMessage(q.error)}</Alert> : total === 0 ? (
          <EmptyState icon={ScrollText} title="Sin registros" description="No hay actividad con estos filtros." />
        ) : (
          <>
            <ul className="divide-y divide-line">
              {q.data?.rows.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => setOpen(r)} className="flex w-full flex-col gap-1 px-4 py-3 text-left hover:bg-mist/50 sm:flex-row sm:items-center sm:gap-4">
                    <span className="w-32 shrink-0 text-xs text-gray-500 tabular sm:text-sm">{formatDateTime(r.created_at, store.timezone)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{r.user_name ?? 'Sistema'}</span>{' '}
                      <span className="text-graphite">{actionLabel(r.action, r.entity).toLowerCase()}</span>
                      {r.reason && <span className="block truncate text-sm text-gray-500">Motivo: {r.reason}</span>}
                    </span>
                    <span className="shrink-0 text-xs text-gray-500">{ENTITY_LABEL[r.entity] ?? r.entity}</span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm text-gray-600">
              <span>{total} registros</span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" aria-label="Página anterior" disabled={page === 0} onClick={() => setPage((p) => p - 1)} icon={<ChevronLeft className="size-4" />} />
                <span className="tabular">{page + 1} / {pages}</span>
                <Button size="sm" variant="secondary" aria-label="Página siguiente" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} icon={<ChevronRight className="size-4" />} />
              </div>
            </div>
          </>
        )}
      </Card>
      {open && <AuditDetail row={open} timeZone={store.timezone} onClose={() => setOpen(null)} />}
    </>
  )
}

function AuditDetail({ row, timeZone, onClose }: { row: AuditRow; timeZone: string; onClose: () => void }) {
  const rows = detailRows(row.details)
  const link = entityLink(row.entity, row.entity_id)
  const hasBefore = rows.some((r) => r.before !== undefined)
  return (
    <Dialog open onClose={onClose} title={actionLabel(row.action, row.entity)} description={`${row.user_name ?? 'Sistema'} · ${formatDateTime(row.created_at, timeZone)}`}
      footer={<>{link && <Link to={link} className="inline-flex h-10 items-center rounded-lg border border-line px-4 text-sm font-medium hover:bg-mist">Ver documento</Link>}<Button onClick={onClose}>Cerrar</Button></>}>
      <div className="space-y-3 text-sm">
        <p><span className="text-gray-500">Módulo:</span> {ENTITY_LABEL[row.entity] ?? row.entity}</p>
        {row.reason && <p><span className="text-gray-500">Motivo:</span> {row.reason}</p>}
        {rows.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full text-sm">
              <thead className="bg-mist/60 text-left text-xs uppercase text-gray-500">
                <tr><th className="px-3 py-2">Dato</th>{hasBefore && <th className="px-3 py-2">Antes</th>}<th className="px-3 py-2">{hasBefore ? 'Después' : 'Valor'}</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.field} className="border-t border-line align-top">
                    <td className="px-3 py-2 font-medium">{r.field}</td>
                    {hasBefore && <td className="[overflow-wrap:anywhere] px-3 py-2 text-gray-500">{r.before ?? ''}</td>}
                    <td className="[overflow-wrap:anywhere] px-3 py-2">{r.after}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Dialog>
  )
}

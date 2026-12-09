import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { LockKeyhole, Unlock } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field'
import { useToast } from '@/components/ui/toastContext'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney } from '@/lib/format'
import { isValidAmount, parseDecimal } from '@/lib/numbers'
import { cn } from '@/lib/cn'
import { cashKey } from './shared'
import { fetchMovements } from '@/features/cash/cash.service'
import { cashOpenStatusKey, closeCashSession, fetchCashOpenStatus, fetchRegisters, openCashSession, type CashSummary } from './pos.service'


export function OpenCashDialog({ storeId, onClose }: { storeId: string; onClose: () => void }) {
  const toast = useToast()
  const qc = useQueryClient()
  const registers = useQuery({ queryKey: ['cash-registers', storeId], queryFn: () => fetchRegisters(storeId) })
  const status = useQuery({ queryKey: cashOpenStatusKey(storeId), queryFn: () => fetchCashOpenStatus(storeId) })
  // Fondo que dejó puesto el administrador al autorizar (no se cambia).
  const preset = status.data?.opening_amount ?? null
  const [registerId, setRegisterId] = useState('')
  const [typed, setTyped] = useState('')
  const amount = preset !== null ? String(preset) : typed
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  const selected = registerId || registers.data?.[0]?.id || ''

  const open = useSafeMutation({
    mutationFn: () => openCashSession(storeId, selected, parseDecimal(amount) ?? 0, notes),
    onSuccess: () => {
      toast.success('Caja abierta.')
      void qc.invalidateQueries({ queryKey: cashKey(storeId) })
      void qc.invalidateQueries({ queryKey: cashOpenStatusKey(storeId) })
      void qc.invalidateQueries({ queryKey: ['cash-sessions', storeId] })
      void qc.invalidateQueries({ queryKey: ['cash-session'] })
      onClose()
    },
  })

  const submit = () => {
    const a = parseDecimal(amount) ?? 0
    if (!selected) return setError('No hay cajas activas configuradas.')
    if (!isValidAmount(a, 2)) return setError('Monto de apertura no válido.')
    setError(null)
    open.mutate()
  }

  return (
    <Dialog open onClose={onClose} busy={open.isPending} title="Abrir caja" description="Indique el efectivo con el que inicia (fondo de caja)."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={open.isPending} icon={<Unlock className="size-4" />}>Abrir caja</Button></>}>
      {registers.isLoading || status.isLoading ? <Spinner /> : status.data && !status.data.can_open ? (
        <Alert tone="warning" data-testid="cash-open-denied">La caja la abre el administrador. Pídale que lo autorice para abrirla hoy.</Alert>
      ) : (
        <div className="space-y-4">
          {(error || open.error || registers.error) && <Alert tone="error">{error ?? toUserMessage(open.error ?? registers.error)}</Alert>}
          <SelectField label="Caja" value={selected} onChange={(e) => setRegisterId(e.target.value)}>
            {registers.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </SelectField>
          <TextField label="Efectivo inicial" inputMode="decimal" value={amount} onChange={(e) => setTyped(e.target.value)} placeholder="0.00" autoFocus
            readOnly={preset !== null} hint={preset !== null ? 'Fondo indicado por el administrador.' : undefined} data-testid="open-amount" />
          <TextAreaField label="Notas" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
        </div>
      )}
    </Dialog>
  )
}

export function CloseCashDialog({ storeId, session, currency, timeZone, onClose }: { storeId: string; session: CashSummary; currency: string; timeZone: string; onClose: () => void }) {
  const qc = useQueryClient()
  const [counted, setCounted] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<CashSummary | null>(null)
  // Detalle de lo sacado y metido (con su motivo), para revisarlo al cerrar.
  const movs = useQuery({ queryKey: ['cash-movements', session.session_id], queryFn: () => fetchMovements(session.session_id), enabled: !session.offline })
  const manual = (movs.data ?? []).filter((m) => m.movement_type === 'income' || m.movement_type === 'expense')
  const c = parseDecimal(counted)
  const diff = c !== null && !Number.isNaN(c) ? Math.round((c - session.expected_amount) * 100) / 100 : null

  const close = useSafeMutation({
    mutationFn: () => closeCashSession(session.session_id, c as number, notes),
    onSuccess: (r) => {
      setResult(r)
      void qc.invalidateQueries({ queryKey: cashKey(storeId) })
      void qc.invalidateQueries({ queryKey: ['cash-sessions', storeId] })
      void qc.invalidateQueries({ queryKey: ['cash-session'] })
    },
  })

  const submit = () => {
    if (!isValidAmount(c, 2)) return setError('Indique el efectivo contado.')
    if (diff !== 0 && !session.partial && notes.trim().length < 3) return setError('Hay diferencia: explique el motivo en las notas.')
    setError(null)
    close.mutate()
  }

  // Lo anulado en esta misma caja ya viene restado de ventas y abonos.
  const rows: Array<[string, number, boolean?]> = [
    ['Fondo inicial', session.opening_amount],
    ['Ventas en efectivo', session.cash_sales],
    ['Abonos en efectivo', session.cash_payments],
    ['Dinero metido', session.income],
    ['Dinero sacado', session.expense],
    ...(session.refunds !== 0 ? [['Anulaciones de ventas/abonos de otros días', session.refunds] as [string, number]] : []),
    ['Efectivo esperado', session.expected_amount, true],
  ]

  return (
    <Dialog open onClose={onClose} busy={close.isPending} title={result ? 'Caja cerrada' : 'Cerrar caja'}
      description={`${session.register_name} · abierta ${formatDateTime(session.opened_at, timeZone)}`}
      footer={result ? <Button onClick={onClose}>Listo</Button> : (
        <><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="dark" onClick={submit} loading={close.isPending} icon={<LockKeyhole className="size-4" />}>Cerrar caja</Button></>
      )}>
      <div className="space-y-4">
        {(error || close.error) && <Alert tone="error">{error ?? toUserMessage(close.error)}</Alert>}
        <dl className="divide-y divide-line rounded-lg border border-line text-sm">
          {rows.map(([label, value, strong]) => (
            <div key={label} className={cn('flex justify-between px-3 py-2', strong && 'bg-mist font-semibold')}>
              <dt>{label}</dt><dd className="tabular">{formatMoney(value, currency)}</dd>
            </div>
          ))}
        </dl>
        {(session.voided_same ?? 0) > 0 && (
          <p className="text-xs text-gray-500" data-testid="close-voided">Lo anulado ({formatMoney(session.voided_same ?? 0, currency)}) ya no se cuenta en ventas ni abonos.</p>
        )}
        {manual.length > 0 && (
          <div className="rounded-lg border border-line text-sm" data-testid="close-movements">
            <p className="border-b border-line bg-mist px-3 py-2 font-semibold">Dinero sacado y metido</p>
            <ul className="divide-y divide-line">
              {manual.map((m) => (
                <li key={m.id} className="flex justify-between gap-3 px-3 py-2">
                  <span className="min-w-0">{m.reference_type === 'employee_charge' || m.reference_type === 'employee_payment' ? (m.movement_type === 'expense' ? 'Empleado' : 'Devuelto') : m.reference_type === 'purchase' ? 'Compra' : m.movement_type === 'expense' ? (m.from_profit === false ? 'Sacado de lo vendido' : 'Sacado de la ganancia') : 'Metido'} · {m.description || '—'} <span className="text-xs text-gray-500">{formatDateTime(m.created_at, timeZone)}</span></span>
                  <span className={cn('shrink-0 tabular font-medium', m.movement_type === 'expense' ? 'text-red-700' : 'text-emerald-700')}>{m.movement_type === 'expense' ? '−' : '+'}{formatMoney(Math.abs(m.amount), currency)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {session.offline && (
          <Alert tone="warning">
            Sin internet: {session.partial ? 'no se conoce todo lo vendido antes de la última descarga; la diferencia la calcula la nube al recibir el cierre.' : 'cifras calculadas en esta computadora. La nube confirma el cierre al volver la conexión y avisa si algo no cuadra.'}
          </Alert>
        )}
        <p className="text-xs text-gray-500">
          {session.sales_count} ventas · tarjeta {formatMoney(session.card_total, currency)} · transferencia {formatMoney(session.transfer_total, currency)} · crédito {formatMoney(session.credit_total, currency)} (no son efectivo)
        </p>
        {result ? (
          result.difference === undefined ? (
            <Alert tone="info" title="Cierre guardado sin internet">Contado {formatMoney(result.counted_amount, currency)}. Se enviará al volver la conexión.</Alert>
          ) : (
            <Alert tone={result.difference === 0 ? 'success' : 'warning'} title={result.difference === 0 ? 'Caja cuadrada' : (result.difference ?? 0) > 0 ? 'Sobrante' : 'Faltante'}>
              Contado {formatMoney(result.counted_amount, currency)} · diferencia {formatMoney(result.difference, currency)}{session.offline ? ' (sin internet: se confirmará al enviar)' : ''}
            </Alert>
          )
        ) : (
          <>
            <TextField label="Efectivo contado" inputMode="decimal" value={counted} onChange={(e) => setCounted(e.target.value)} autoFocus
              hint={diff === null ? 'Cuente el efectivo físico de la gaveta.' : session.partial ? 'La diferencia la calcula la nube al recibir el cierre.' : diff === 0 ? 'Cuadra con lo esperado.' : `${diff > 0 ? 'Sobrante' : 'Faltante'}: ${formatMoney(Math.abs(diff), currency)}`} />
            <TextAreaField label="Notas del cierre" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
          </>
        )}
      </div>
    </Dialog>
  )
}

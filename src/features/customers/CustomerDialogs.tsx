import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { Ban, HandCoins, PencilLine, Save } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { cashKey } from '@/features/pos/shared'
import { toUserMessage } from '@/lib/errors'
import { formatDate, formatMoney } from '@/lib/format'
import { isValidAmount, newOpId, parseDecimal } from '@/lib/numbers'
import { BankAccountSelect } from '@/features/banks/BankAccountSelect'
import { offlineSelling } from '@/desktop/offlineContext'
import { allocateFifo, validateManual } from './allocation'
import { openReceipt } from './shared'
import {
  correctPayment, customerKeys, fetchCustomer, fetchOpenReceivables, METHOD_LABEL, receiptCode, registerPayment, reregisterPayment, saveCustomer, voidPayment,
  type Customer, type PaymentResult, type PaymentRow,
} from './customers.service'

function invalidateCustomer(qc: ReturnType<typeof useQueryClient>, storeId: string, customerId?: string) {
  void qc.invalidateQueries({ queryKey: customerKeys.all(storeId) })
  if (customerId) void qc.invalidateQueries({ queryKey: customerKeys.one(customerId) })
  void qc.invalidateQueries({ queryKey: ['customer-detail'] })
  void qc.invalidateQueries({ queryKey: ['payments', storeId] })
  void qc.invalidateQueries({ queryKey: ['portfolio', storeId] })
  void qc.invalidateQueries({ queryKey: ['pos-customers', storeId] })
  void qc.invalidateQueries({ queryKey: ['dashboard', storeId] })
}

// ---------------------------------------------------------------------
// Alta / edición de cliente
// ---------------------------------------------------------------------
export function CustomerFormDialog({ storeId, customer, onClose, onSaved }: { storeId: string; customer: Customer | null; onClose: () => void; onSaved?: (id: string) => void }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const canCredit = can('credit.manage')
  const [name, setName] = useState(customer?.full_name ?? '')
  const [phone, setPhone] = useState(customer?.phone ?? '')
  const [idNumber, setIdNumber] = useState(customer?.id_number ?? '')
  const [address, setAddress] = useState(customer?.address ?? '')
  const [notes, setNotes] = useState(customer?.notes ?? '')
  const [active, setActive] = useState(customer?.active ?? true)
  const [limit, setLimit] = useState(customer ? String(customer.credit_limit) : '')
  const [days, setDays] = useState(customer?.credit_days ? String(customer.credit_days) : '')
  const [blocked, setBlocked] = useState(customer?.credit_blocked ?? false)
  const [error, setError] = useState<string | null>(null)

  const save = useSafeMutation({
    mutationFn: () => saveCustomer(storeId, customer?.id ?? null, {
      full_name: name, phone, address, id_number: idNumber, notes, active,
      credit: canCredit ? { credit_limit: parseDecimal(limit) ?? 0, credit_days: days ? Number(days) : null, credit_blocked: blocked } : undefined,
    }),
    onSuccess: (id) => {
      toast.success(customer ? 'Cliente actualizado.' : 'Cliente registrado.')
      invalidateCustomer(qc, storeId, id)
      if (onSaved) onSaved(id)
      else onClose()
    },
  })

  const submit = () => {
    if (name.trim().length < 2) return setError('Escriba el nombre del cliente.')
    if (canCredit) {
      const l = parseDecimal(limit) ?? 0
      if (!isValidAmount(l, 2)) return setError('Límite de crédito no válido.')
      if (days && !(Number.isInteger(Number(days)) && Number(days) >= 1 && Number(days) <= 365)) return setError('Días de crédito entre 1 y 365.')
    }
    setError(null)
    save.mutate()
  }

  return (
    <Dialog open onClose={onClose} busy={save.isPending} size="lg" title={customer ? 'Editar cliente' : 'Nuevo cliente'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={save.isPending} icon={<Save className="size-4" />}>Guardar</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {(error || save.error) && <Alert tone="error" className="sm:col-span-2">{error ?? toUserMessage(save.error)}</Alert>}
        <TextField label="Nombre completo" required value={name} onChange={(e) => setName(e.target.value)} maxLength={160} containerClassName="sm:col-span-2" autoFocus />
        <TextField label="Teléfono" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} inputMode="tel" />
        <TextField label="Cédula / identificación" value={idNumber} onChange={(e) => setIdNumber(e.target.value)} maxLength={40} />
        <TextField label="Dirección" value={address} onChange={(e) => setAddress(e.target.value)} maxLength={300} containerClassName="sm:col-span-2" />
        <fieldset className="space-y-3 rounded-lg border border-line p-3 sm:col-span-2">
          <legend className="px-1 text-sm font-semibold">Crédito</legend>
          {canCredit ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label="Límite de crédito" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="0.00" hint="0 = solo contado." />
              <TextField label="Días de crédito" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} placeholder="Según configuración" />
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" className="size-4 accent-ink" checked={blocked} onChange={(e) => setBlocked(e.target.checked)} />
                Bloquear nuevas ventas al crédito (puede seguir abonando)
              </label>
            </div>
          ) : (
            <p className="text-sm text-gray-500">
              {customer ? `Límite ${formatMoney(customer.credit_limit)}${customer.credit_blocked ? ' · bloqueado' : ''}. ` : ''}
              Solo un usuario con permiso de gestión de crédito puede cambiar el límite o bloquearlo.
            </p>
          )}
        </fieldset>
        <TextAreaField label="Notas" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} containerClassName="sm:col-span-2" />
        {customer && (
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="size-4 accent-ink" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Cliente activo (los inactivos no aparecen en el punto de venta)
          </label>
        )}
      </div>
    </Dialog>
  )
}

// ---------------------------------------------------------------------
// Registrar abono
// ---------------------------------------------------------------------
export function RegisterPaymentDialog({ storeId, customer, currency, timeZone, onClose, onDone, initial, replaces, title = 'Registrar abono' }: {
  storeId: string; customer: Customer; currency: string; timeZone: string; onClose: () => void; onDone: (r: PaymentResult) => void
  /** Abono anulado que se vuelve a registrar: se llenan sus datos (se pueden cambiar). */
  initial?: { amount: number; method: string; reference: string | null; bank_account_id: string | null; notes?: string | null }
  title?: string
  /** Id del abono anulado que se vuelve a registrar. */
  replaces?: string
}) {
  const qc = useQueryClient()
  const recs = useQuery({ queryKey: ['customer-detail', customer.id, 'open'], queryFn: () => fetchOpenReceivables(customer.id) })
  const [opId] = useState(newOpId)
  const [amount, setAmount] = useState(initial ? Number(initial.amount).toFixed(2) : '')
  const [method, setMethod] = useState<'cash' | 'card' | 'transfer'>(initial && ['cash', 'card', 'transfer'].includes(initial.method) ? initial.method as 'cash' | 'card' | 'transfer' : 'cash')
  const [reference, setReference] = useState(initial?.reference ?? '')
  const [bankAccount, setBankAccount] = useState(initial?.bank_account_id ?? '')
  const [notes, setNotes] = useState(initial?.notes ?? '')
  const [manual, setManual] = useState(false)
  // Sin internet el abono se aplica a las facturas que vencen antes (como la nube al recibirlo).
  const offline = offlineSelling(storeId)
  const [manualAmounts, setManualAmounts] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)

  const amt = parseDecimal(amount)
  const amountOk = amt !== null && !Number.isNaN(amt) && amt > 0 && isValidAmount(amt, 2)
  const targets = (recs.data ?? []).map((r) => ({ id: r.id, balance: r.balance }))
  const preview = amountOk ? allocateFifo(targets, amt) : new Map<string, number>()
  const manualMap = new Map(Object.entries(manualAmounts).map(([k, v]) => [k, parseDecimal(v) ?? 0] as [string, number]).filter(([, v]) => v !== 0))
  const due = customer.balance

  const pay = useSafeMutation({
    mutationFn: () => {
      const input = {
        clientOpId: opId, customerId: customer.id, amount: amt as number, method, reference, notes, bankAccountId: bankAccount || null,
        allocations: manual ? [...manualMap].map(([receivable_id, a]) => ({ receivable_id, amount: a })) : null,
      }
      return replaces ? reregisterPayment(storeId, replaces, input) : registerPayment(storeId, input)
    },
    onSuccess: (r) => {
      invalidateCustomer(qc, storeId, customer.id)
      void qc.invalidateQueries({ queryKey: cashKey(storeId) })
      onDone(r)
    },
  })

  const submit = () => {
    if (!amountOk) return setError('Indique un monto válido.')
    if ((amt as number) > due) return setError(`El abono no puede superar el saldo (${formatMoney(due, currency)}).`)
    if (manual) {
      const msg = validateManual(targets, manualMap, amt as number)
      if (msg) return setError(msg)
    }
    if (reference.length > 100) return setError('Referencia demasiado larga.')
    if (method !== 'cash' && !bankAccount) return setError('Elija la cuenta bancaria donde entra el pago.')
    setError(null)
    pay.mutate()
  }

  return (
    <Dialog open onClose={onClose} busy={pay.isPending} size="lg" title={title} description={`${customer.full_name} · saldo ${formatMoney(due, currency)}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={pay.isPending} icon={<HandCoins className="size-4" />}>Registrar abono</Button></>}>
      <div className="space-y-4">
        {(error || pay.error) && <Alert tone="error">{error ?? toUserMessage(pay.error)}</Alert>}
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField label="Monto" required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" autoFocus
            hint={<button type="button" className="font-medium underline" onClick={() => setAmount(due.toFixed(2))}>Pagar todo ({formatMoney(due, currency)})</button>} />
          <SelectField label="Forma de pago" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
            <option value="cash">Efectivo</option><option value="card">Tarjeta</option><option value="transfer">Transferencia</option>
          </SelectField>
          <TextField label="Referencia" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} disabled={method === 'cash'} />
        </div>
        {offline && <Alert tone="warning">Sin internet: el abono queda guardado en esta computadora con un recibo de la serie del equipo y se envía solo al volver la conexión.</Alert>}
        {method === 'cash' ? <p className="text-xs text-gray-500">El efectivo se registra en su caja abierta.</p>
          : <BankAccountSelect storeId={storeId} method={method} value={bankAccount} onChange={setBankAccount} />}

        <div className="rounded-lg border border-line">
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <p className="text-sm font-semibold">Aplicación a facturas</p>
            {offline ? <span className="text-xs text-amber-800">Sin internet</span> : (
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" className="size-4 accent-ink" checked={manual} onChange={(e) => setManual(e.target.checked)} />
                Elegir facturas
              </label>
            )}
          </div>
          {recs.isLoading ? <Spinner className="m-3" /> : recs.error ? <Alert tone="error" className="m-3">{toUserMessage(recs.error)}</Alert> : (
            <ul className="max-h-60 divide-y divide-line overflow-y-auto text-sm">
              {recs.data?.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span className="min-w-0">
                    <span className="font-medium">{r.invoice_code}</span>
                    <span className="block text-xs text-gray-500">Saldo {formatMoney(r.balance, currency)}{r.due_date ? ` · vence ${formatDate(`${r.due_date}T12:00:00Z`, timeZone)}` : ''}</span>
                  </span>
                  {manual ? (
                    <input aria-label={`Monto para ${r.invoice_code}`} inputMode="decimal" placeholder="0.00" value={manualAmounts[r.id] ?? ''}
                      onChange={(e) => setManualAmounts((m) => ({ ...m, [r.id]: e.target.value }))} className="h-8 w-28 rounded-md border border-line px-2 text-right tabular" />
                  ) : (
                    <span className="tabular text-gray-700">{preview.has(r.id) ? formatMoney(preview.get(r.id), currency) : '—'}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!manual && <p className="border-t border-line px-3 py-2 text-xs text-gray-500">Se aplica primero a las facturas que vencen antes.</p>}
        </div>
        <TextAreaField label="Notas" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
      </div>
    </Dialog>
  )
}

// ---------------------------------------------------------------------
// Anular abono
// ---------------------------------------------------------------------
export function VoidPaymentDialog({ storeId, paymentId, label, isCash, onClose }: { storeId: string; paymentId: string; label: string; isCash: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const mutation = useSafeMutation({
    mutationFn: () => voidPayment(storeId, paymentId, reason.trim()),
    onSuccess: () => {
      toast.success(`Abono ${label} anulado.`)
      invalidateCustomer(qc, storeId)
      void qc.invalidateQueries({ queryKey: ['payment', paymentId] })
      void qc.invalidateQueries({ queryKey: cashKey(storeId) })
      onClose()
    },
  })
  const submit = () => {
    if (reason.trim().length < 3) return setError('Indique el motivo de la anulación.')
    setError(null)
    mutation.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={mutation.isPending} title={`Anular abono ${label}`}
      description="El saldo vuelve a las facturas del cliente. Queda auditado y no se puede deshacer."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="danger" onClick={submit} loading={mutation.isPending} icon={<Ban className="size-4" />}>Anular abono</Button></>}>
      <div className="space-y-4">
        {(error || mutation.error) && <Alert tone="error">{error ?? toUserMessage(mutation.error)}</Alert>}
        {isCash && <Alert tone="warning">La devolución del efectivo se registrará en su caja abierta.</Alert>}
        <TextAreaField label="Motivo" required value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoFocus />
      </div>
    </Dialog>
  )
}

// ---------------------------------------------------------------------
// Corregir abono (anula el original y registra el corregido en un paso)
// ---------------------------------------------------------------------
export interface CorrectTarget {
  id: string; label: string; amount: number; method: string; reference: string | null; bank_account_id: string | null; customer_id: string
}

export function CorrectPaymentDialog({ storeId, payment, currency, onClose, onDone }: {
  storeId: string; payment: CorrectTarget; currency: string; onClose: () => void; onDone?: (newId: string) => void
}) {
  const qc = useQueryClient()
  // Lo máximo es lo que debe hoy más este abono (que vuelve a la deuda al corregirlo).
  const cust = useQuery({ queryKey: customerKeys.one(payment.customer_id), queryFn: () => fetchCustomer(payment.customer_id) })
  const maxAmount = Math.round(((cust.data?.balance ?? 0) + payment.amount) * 100) / 100
  const toast = useToast()
  const [opId] = useState(newOpId)
  const [amount, setAmount] = useState(payment.amount.toFixed(2))
  const [method, setMethod] = useState<'cash' | 'card' | 'transfer'>(payment.method as 'cash' | 'card' | 'transfer')
  const [reference, setReference] = useState(payment.reference ?? '')
  const [bankAccount, setBankAccount] = useState(payment.bank_account_id ?? '')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const amt = parseDecimal(amount)
  const amountOk = amt !== null && !Number.isNaN(amt) && amt > 0 && isValidAmount(amt, 2)
  const diff = amountOk ? Math.round(((amt as number) - payment.amount) * 100) / 100 : 0

  const save = useSafeMutation({
    mutationFn: () => correctPayment(storeId, {
      paymentId: payment.id, clientOpId: opId, amount: amt as number, method, reason: reason.trim(), bankAccountId: bankAccount || null, reference,
    }),
    onSuccess: (r) => {
      toast.success(`Abono corregido. Nuevo recibo ${receiptCode(r.payment_number)}.`)
      invalidateCustomer(qc, storeId, payment.customer_id)
      void qc.invalidateQueries({ queryKey: ['payment'] })
      void qc.invalidateQueries({ queryKey: cashKey(storeId) })
      if (onDone) onDone(r.payment_id)
      else onClose()
    },
  })

  const submit = () => {
    if (!amountOk) return setError('Indique un monto válido.')
    if (cust.data && (amt as number) > maxAmount) return setError(`El abono no puede superar lo que debe el cliente (${formatMoney(maxAmount, currency)}).`)
    if (method !== 'cash' && !bankAccount) return setError('Elija la cuenta bancaria donde entra el pago.')
    if (diff === 0 && method === payment.method && (method === 'cash' || (bankAccount === (payment.bank_account_id ?? '') && reference.trim() === (payment.reference ?? '')))) {
      return setError('No cambió nada.')
    }
    if (reason.trim().length < 3) return setError('Indique el motivo de la corrección.')
    setError(null)
    save.mutate()
  }

  const wasCash = payment.method === 'cash'
  const isCash = method === 'cash'
  return (
    <Dialog open onClose={onClose} busy={save.isPending} size="lg" title={`Corregir abono ${payment.label}`}
      description={`Ahora: ${formatMoney(payment.amount, currency)} en ${METHOD_LABEL[payment.method]?.toLowerCase() ?? payment.method}.`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={save.isPending} icon={<PencilLine className="size-4" />}>Guardar corrección</Button></>}>
      <div className="space-y-4">
        {(error || save.error) && <Alert tone="error">{error ?? toUserMessage(save.error)}</Alert>}
        <div className="grid gap-3 sm:grid-cols-3">
          <TextField label="Monto correcto" required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus
            hint={cust.data ? `Máximo ${formatMoney(maxAmount, currency)}` : undefined} />
          <SelectField label="Forma de pago" value={method} onChange={(e) => setMethod(e.target.value as typeof method)}>
            <option value="cash">Efectivo</option><option value="card">Tarjeta</option><option value="transfer">Transferencia</option>
          </SelectField>
          <TextField label="Referencia" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} disabled={isCash} />
        </div>
        {!isCash && <BankAccountSelect storeId={storeId} method={method} value={bankAccount} onChange={setBankAccount} />}
        <ul className="divide-y divide-line rounded-lg border border-line text-sm" data-testid="correct-summary">
          <li className="px-3 py-2"><b>{payment.label}</b> queda anulado y su monto vuelve a la deuda del cliente.</li>
          <li className="px-3 py-2">Se registra el abono correcto de <b>{amountOk ? formatMoney(amt, currency) : '—'}</b> con recibo nuevo, en las mismas facturas y con la misma fecha.</li>
          {amountOk && diff !== 0 && (
            <li className="px-3 py-2">La deuda del cliente {diff > 0 ? 'baja' : 'sube'} <b>{formatMoney(Math.abs(diff), currency)}</b>.</li>
          )}
          {(wasCash || isCash) && (
            <li className="px-3 py-2">
              Caja abierta: {wasCash && isCash
                ? (diff === 0 ? 'sin cambio.' : diff > 0 ? `entran ${formatMoney(diff, currency)} más.` : `salen ${formatMoney(-diff, currency)} para devolver.`)
                : wasCash ? `salen ${formatMoney(payment.amount, currency)} (ya no es efectivo).` : `entran ${amountOk ? formatMoney(amt, currency) : '—'} en efectivo.`}
            </li>
          )}
        </ul>
        <TextAreaField label="Motivo" required value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Ej.: me equivoqué en el monto" />
      </div>
    </Dialog>
  )
}

/** Abono anulado por error: se registra otra vez (recibo nuevo), con sus mismos datos. */
export function RegisterAgainDialog({ payment, onClose }: { payment: PaymentRow; onClose: () => void }) {
  const store = useStore()
  const toast = useToast()
  const c = useQuery({ queryKey: customerKeys.one(payment.customer_id), queryFn: () => fetchCustomer(payment.customer_id) })
  if (!c.data) return c.error ? <Alert tone="error">{toUserMessage(c.error)}</Alert> : null
  if (c.data.balance <= 0) {
    toast.error(`${c.data.full_name} ya no debe nada: no hay a qué aplicar el abono.`)
    onClose()
    return null
  }
  return (
    <RegisterPaymentDialog storeId={store.store_id} customer={c.data} currency={store.currency_symbol} timeZone={store.timezone} title="Volver a registrar el abono" replaces={payment.id}
      initial={{ amount: Math.min(Number(payment.amount), c.data.balance), method: payment.method, reference: payment.reference, bank_account_id: payment.bank_account_id, notes: payment.notes }}
      onClose={onClose}
      onDone={(r) => { toast.success(`Abono registrado otra vez: recibo R-${String(r.payment_number).padStart(6, '0')}.`); onClose(); openReceipt(r.payment_id, false) }} />
  )
}

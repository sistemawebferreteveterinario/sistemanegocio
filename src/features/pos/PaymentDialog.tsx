import { useState } from 'react'
import { Banknote, CreditCard, Landmark, ReceiptText } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { TextAreaField, TextField } from '@/components/ui/Field'
import { useAuth } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { formatMoney } from '@/lib/format'
import { parseDecimal } from '@/lib/numbers'
import { paymentSummary, round2, type PaymentInput } from './cart'
import type { PosCustomer } from './pos.service'

export interface CheckoutData {
  payments: PaymentInput[]
  cashReceived: number | null
  dueDate: string | null
  notes: string
  creditOverride: boolean
}

interface Props {
  total: number
  currency: string
  customer: PosCustomer | null
  defaultDueDate: string | null
  busy: boolean
  error: unknown
  onConfirm: (d: CheckoutData) => void
  onClose: () => void
}

const amt = (s: string) => {
  const n = parseDecimal(s)
  return n === null || Number.isNaN(n) ? 0 : round2(n)
}

export function PaymentDialog({ total, currency, customer, defaultDueDate, busy, error, onConfirm, onClose }: Props) {
  const { can } = useAuth()
  const canCredit = can('credit.sell')
  const [cash, setCash] = useState(String(total.toFixed(2)))
  const [card, setCard] = useState('')
  const [cardRef, setCardRef] = useState('')
  const [transfer, setTransfer] = useState('')
  const [transferRef, setTransferRef] = useState('')
  const [received, setReceived] = useState('')
  const [dueDate, setDueDate] = useState(defaultDueDate ?? '')
  const [notes, setNotes] = useState('')
  const [override, setOverride] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  const payments: PaymentInput[] = [
    { method: 'cash', amount: amt(cash) },
    { method: 'card', amount: amt(card), reference: cardRef.trim() },
    { method: 'transfer', amount: amt(transfer), reference: transferRef.trim() },
  ]
  const receivedNum = received.trim() ? amt(received) : null
  const s = paymentSummary(total, payments, receivedNum)
  const available = customer ? round2(customer.credit_limit - customer.balance) : 0
  const exceeds = s.credit > 0 && customer !== null && s.credit > available
  const canOverride = can('credit.override_limit')

  const preset = (kind: 'cash' | 'card' | 'transfer' | 'credit') => {
    setCash(kind === 'cash' ? total.toFixed(2) : '')
    setCard(kind === 'card' ? total.toFixed(2) : '')
    setTransfer(kind === 'transfer' ? total.toFixed(2) : '')
    setReceived('')
  }

  const confirm = () => {
    if (s.error) return setLocalError(s.error)
    if (s.credit > 0) {
      if (!canCredit) return setLocalError('No tiene permiso para vender al crédito. Complete el pago.')
      if (!customer) return setLocalError('Para dejar saldo al crédito seleccione un cliente.')
      if (customer.credit_blocked) return setLocalError('El crédito de este cliente está bloqueado.')
      if (exceeds && !(canOverride && override)) return setLocalError(`Supera el crédito disponible (${formatMoney(Math.max(available, 0), currency)}).`)
    }
    if (amt(card) > 0 && cardRef.trim().length > 100) return setLocalError('Referencia demasiado larga.')
    setLocalError(null)
    onConfirm({ payments, cashReceived: s.cash > 0 ? receivedNum : null, dueDate: s.credit > 0 && dueDate ? dueDate : null, notes, creditOverride: exceeds && override })
  }

  const methods: Array<{ key: 'cash' | 'card' | 'transfer' | 'credit'; label: string; icon: typeof Banknote }> = [
    { key: 'cash', label: 'Efectivo', icon: Banknote },
    { key: 'card', label: 'Tarjeta', icon: CreditCard },
    { key: 'transfer', label: 'Transferencia', icon: Landmark },
    ...(canCredit ? [{ key: 'credit' as const, label: 'Crédito', icon: ReceiptText }] : []),
  ]

  return (
    <Dialog open onClose={onClose} busy={busy} size="lg" title="Cobrar" description={`Total a pagar ${formatMoney(total, currency)}`}
      footer={<><Button variant="secondary" onClick={onClose} disabled={busy}>Volver</Button><Button size="lg" onClick={confirm} loading={busy}>Confirmar venta</Button></>}>
      <div className="space-y-4">
        {(localError || error) ? <Alert tone="error">{localError ?? toUserMessage(error)}</Alert> : null}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {methods.map((m) => (
            <button key={m.key} type="button" onClick={() => preset(m.key)} className="flex flex-col items-center gap-1 rounded-lg border border-line bg-white p-3 text-sm font-medium hover:border-ink hover:bg-mist">
              <m.icon className="size-5" aria-hidden="true" /> {m.key === 'credit' ? 'Todo al crédito' : `Todo en ${m.label.toLowerCase()}`}
            </button>
          ))}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Efectivo" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} autoFocus />
          <TextField label="Efectivo recibido (para el vuelto)" inputMode="decimal" value={received} onChange={(e) => setReceived(e.target.value)} placeholder={cash || '0.00'} disabled={amt(cash) === 0} />
          <TextField label="Tarjeta" inputMode="decimal" value={card} onChange={(e) => setCard(e.target.value)} />
          <TextField label="Referencia de tarjeta" value={cardRef} onChange={(e) => setCardRef(e.target.value)} maxLength={100} disabled={amt(card) === 0} />
          <TextField label="Transferencia" inputMode="decimal" value={transfer} onChange={(e) => setTransfer(e.target.value)} />
          <TextField label="Referencia de transferencia" value={transferRef} onChange={(e) => setTransferRef(e.target.value)} maxLength={100} disabled={amt(transfer) === 0} />
        </div>

        <div className="grid grid-cols-3 gap-2 rounded-xl bg-ink p-4 text-white">
          <div><p className="text-xs text-white/60">Pagado</p><p className="text-lg font-bold tabular">{formatMoney(s.paid, currency)}</p></div>
          <div><p className="text-xs text-white/60">Al crédito</p><p className={`text-lg font-bold tabular ${s.credit > 0 ? 'text-brand' : ''}`}>{formatMoney(s.credit, currency)}</p></div>
          <div><p className="text-xs text-white/60">Vuelto</p><p className="text-lg font-bold tabular">{formatMoney(s.change, currency)}</p></div>
        </div>

        {s.credit > 0 && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            {!customer ? (
              <Alert tone="warning">Seleccione un cliente para dejar el saldo al crédito.</Alert>
            ) : (
              <p className="text-sm">
                <span className="font-medium">{customer.full_name}</span> · saldo {formatMoney(customer.balance, currency)} · disponible{' '}
                <span className={exceeds ? 'font-semibold text-red-600' : 'font-semibold'}>{formatMoney(Math.max(available, 0), currency)}</span>
              </p>
            )}
            {exceeds && canOverride && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5 size-4 accent-ink" checked={override} onChange={(e) => setOverride(e.target.checked)} />
                Autorizo superar el límite de crédito (quedará registrado con mi usuario)
              </label>
            )}
            <TextField label="Fecha de vencimiento" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} hint="Vacío = según los días de crédito del cliente." />
          </div>
        )}
        <TextAreaField label="Notas de la venta" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
      </div>
    </Dialog>
  )
}

import { useState } from 'react'
import { Banknote, CreditCard, Landmark, ReceiptText, Shuffle } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { TextAreaField, TextField } from '@/components/ui/Field'
import { useAuth } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { formatMoney } from '@/lib/format'
import { parseDecimal } from '@/lib/numbers'
import { cn } from '@/lib/cn'
import { buildPayments, cashSuggestions, paymentSummary, round2, type PayMode, type PaymentInput } from './cart'
import { CustomerPicker } from './CustomerPicker'
import { BankAccountSelect } from '@/features/banks/BankAccountSelect'
import type { PosCustomer } from './pos.service'

export interface CheckoutData {
  payments: PaymentInput[]
  cashReceived: number | null
  dueDate: string | null
  notes: string
  creditOverride: boolean
}

interface Props {
  storeId: string
  total: number
  currency: string
  customer: PosCustomer | null
  onCustomerChange: (c: PosCustomer | null) => void
  busy: boolean
  error: unknown
  onConfirm: (d: CheckoutData) => void
  onClose: () => void
  /** Aviso cuando alguien escanea un producto con el cobro abierto. */
  scanNotice?: string | null
  /** Para reutilizar el cobro en «Editar venta». Sin estos, el cobro se ve igual que siempre. */
  title?: string
  totalLabel?: string
  confirmLabel?: string
  intro?: React.ReactNode
  /** Oculta «¿Con cuánto paga?» y el vuelto (al editar se registra el monto exacto). */
  hideCashReceived?: boolean
  initialMode?: PayMode
}

const amt = (s: string) => {
  const n = parseDecimal(s)
  return n === null || Number.isNaN(n) ? 0 : round2(n)
}
const optAmt = (s: string) => (s.trim() ? amt(s) : null)

const MODES: Array<{ key: PayMode; label: string; hint: string; icon: typeof Banknote }> = [
  { key: 'cash', label: 'Efectivo', hint: 'Contado', icon: Banknote },
  { key: 'card', label: 'Tarjeta', hint: 'Contado', icon: CreditCard },
  { key: 'transfer', label: 'Transferencia', hint: 'Contado', icon: Landmark },
  { key: 'mixed', label: 'Varios medios', hint: 'Combinar o una parte al crédito', icon: Shuffle },
  { key: 'credit', label: 'Al crédito', hint: 'Cliente paga después', icon: ReceiptText },
]

/**
 * Cobro de la venta. Lo habitual es contado (efectivo, tarjeta o transferencia):
 * un toque y confirmar. El crédito exige un cliente y queda como opción aparte.
 */
export function PaymentDialog({ storeId, total, currency, customer, onCustomerChange, busy, error, onConfirm, onClose, scanNotice, title = 'Cobrar venta', totalLabel = 'Total a cobrar', confirmLabel, intro, hideCashReceived = false, initialMode = 'cash' }: Props) {
  const { can } = useAuth()
  const canCredit = can('credit.sell')
  const canOverride = can('credit.override_limit')
  const [mode, setMode] = useState<PayMode>(initialMode)
  const [received, setReceived] = useState('')
  const [cardRef, setCardRef] = useState('')
  const [transferRef, setTransferRef] = useState('')
  const [mixedCash, setMixedCash] = useState('')
  const [mixedCard, setMixedCard] = useState('')
  const [mixedTransfer, setMixedTransfer] = useState('')
  const [downPayment, setDownPayment] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [notes, setNotes] = useState('')
  const [showNotes, setShowNotes] = useState(false)
  const [override, setOverride] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const [cardAccount, setCardAccount] = useState('')
  const [transferAccount, setTransferAccount] = useState('')

  const built = buildPayments(mode, total, {
    received: optAmt(received), cardRef, transferRef,
    mixedCash: amt(mixedCash), mixedCard: amt(mixedCard), mixedTransfer: amt(mixedTransfer), downPayment: amt(downPayment),
  })
  const cashReceived = built.cashReceived
  // Tarjeta y transferencia van a la cuenta bancaria elegida, no a la caja.
  const payments = built.payments.map((p) => (p.method === 'card' ? { ...p, bank_account_id: cardAccount || null }
    : p.method === 'transfer' ? { ...p, bank_account_id: transferAccount || null } : p))
  const s = paymentSummary(total, payments, cashReceived)
  const available = customer ? round2(customer.credit_limit - customer.balance) : 0
  const exceeds = s.credit > 0 && customer !== null && s.credit > available
  const modes = MODES.filter((m) => m.key !== 'credit' || canCredit)

  const pick = (m: PayMode) => { setMode(m); setLocalError(null) }

  const confirm = () => {
    if (s.error) return setLocalError(s.error)
    if (s.credit > 0) {
      if (!canCredit) return setLocalError(mode === 'mixed' ? 'Los montos no cubren el total. Complete el pago.' : 'No tiene permiso para vender al crédito.')
      if (!customer) return setLocalError('Para vender al crédito elija el cliente.')
      if (customer.credit_blocked) return setLocalError('El crédito de este cliente está bloqueado.')
      if (exceeds && !(canOverride && override)) return setLocalError(`Supera el crédito disponible del cliente (${formatMoney(Math.max(available, 0), currency)}).`)
    }
    const noAccount = payments.find((p) => p.method !== 'cash' && p.amount > 0 && !p.bank_account_id)
    if (noAccount) return setLocalError(`Elija la cuenta bancaria donde entra la ${noAccount.method === 'card' ? 'tarjeta' : 'transferencia'}.`)
    if (mode === 'credit' && s.credit === 0) return setLocalError('El abono cubre todo el total: cobre la venta de contado.')
    setLocalError(null)
    onConfirm({ payments, cashReceived: s.cash > 0 ? cashReceived : null, dueDate: s.credit > 0 && dueDate ? dueDate : null, notes, creditOverride: exceeds && override })
  }

  const onEnter = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); if (!busy) confirm() }
  }

  return (
    <Dialog open onClose={onClose} busy={busy} size="lg" title={title}
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={busy}>Volver</Button>
        <Button size="lg" onClick={confirm} loading={busy}>{confirmLabel ?? (mode === 'credit' ? 'Confirmar venta al crédito' : 'Confirmar pago')}</Button>
      </>}>
      <div className="space-y-4" onKeyDown={onEnter}>
        <div className="rounded-xl bg-ink px-4 py-3 text-white">
          <p className="text-xs uppercase tracking-wide text-white/60">{totalLabel}</p>
          <p className="text-3xl font-bold tabular">{formatMoney(total, currency)}</p>
        </div>
        {intro}
        {scanNotice && <Alert tone="warning" title="No se agregó el producto escaneado">{scanNotice}</Alert>}

        {(localError || error) ? (
          <Alert tone="error">
            {localError ?? toUserMessage(error)}
            {!localError && /conexión|internet/i.test(toUserMessage(error)) && <span className="mt-1 block font-medium">Cuando vuelva el internet presione otra vez «Confirmar». Si la venta ya alcanzó a guardarse, no se cobra dos veces.</span>}
          </Alert>
        ) : null}

        <fieldset>
          <legend className="mb-2 text-sm font-medium">¿Cómo paga el cliente?</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {modes.map((m) => (
              <button key={m.key} type="button" aria-pressed={mode === m.key} onClick={() => pick(m.key)}
                className={cn('flex flex-col items-center gap-1 rounded-xl border-2 p-3 text-sm transition-colors',
                  mode === m.key ? 'border-ink bg-brand-soft font-semibold' : 'border-line bg-white hover:border-gray-400')}>
                <m.icon className="size-5" aria-hidden="true" />
                <span>{m.label}</span>
                <span className="text-[11px] font-normal text-gray-500">{m.hint}</span>
              </button>
            ))}
          </div>
        </fieldset>

        {mode === 'cash' && !hideCashReceived && (
          <div className="space-y-3">
            <TextField label="¿Con cuánto paga?" inputMode="decimal" value={received} onChange={(e) => setReceived(e.target.value)}
              placeholder={total.toFixed(2)} hint="Déjelo vacío si paga exacto." autoFocus />
            <div className="flex flex-wrap gap-2">
              <QuickButton active={!received.trim()} onClick={() => setReceived('')}>Exacto</QuickButton>
              {cashSuggestions(total).map((v) => (
                <QuickButton key={v} active={optAmt(received) === v} onClick={() => setReceived(String(v))}>{formatMoney(v, currency)}</QuickButton>
              ))}
            </div>
            <div className={cn('rounded-xl p-4 text-center', s.change > 0 ? 'bg-brand-soft' : 'bg-mist')}>
              <p className="text-sm text-gray-600">Vuelto</p>
              <p className="text-3xl font-bold tabular">{formatMoney(s.change, currency)}</p>
            </div>
          </div>
        )}

        {mode === 'card' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="Referencia o n.º de autorización (opcional)" value={cardRef} onChange={(e) => setCardRef(e.target.value)} maxLength={100} autoFocus />
            <BankAccountSelect storeId={storeId} method="card" value={cardAccount} onChange={setCardAccount} />
          </div>
        )}
        {mode === 'transfer' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label="Referencia de la transferencia (opcional)" value={transferRef} onChange={(e) => setTransferRef(e.target.value)} maxLength={100} autoFocus />
            <BankAccountSelect storeId={storeId} method="transfer" value={transferAccount} onChange={setTransferAccount} />
          </div>
        )}

        {mode === 'mixed' && (
          <div className="space-y-3">
            <p className="text-sm text-gray-600">Reparta el total entre los medios que usa el cliente.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label="Efectivo" inputMode="decimal" value={mixedCash} onChange={(e) => setMixedCash(e.target.value)} placeholder="0.00" autoFocus />
              {!hideCashReceived && <TextField label="Efectivo recibido (para el vuelto)" inputMode="decimal" value={received} onChange={(e) => setReceived(e.target.value)} placeholder={mixedCash || '0.00'} disabled={amt(mixedCash) === 0} />}
              <TextField label="Tarjeta" inputMode="decimal" value={mixedCard} onChange={(e) => setMixedCard(e.target.value)} placeholder="0.00" />
              <TextField label="Referencia de tarjeta" value={cardRef} onChange={(e) => setCardRef(e.target.value)} maxLength={100} disabled={amt(mixedCard) === 0} />
              <TextField label="Transferencia" inputMode="decimal" value={mixedTransfer} onChange={(e) => setMixedTransfer(e.target.value)} placeholder="0.00" />
              <TextField label="Referencia de transferencia" value={transferRef} onChange={(e) => setTransferRef(e.target.value)} maxLength={100} disabled={amt(mixedTransfer) === 0} />
              {amt(mixedCard) > 0 && <BankAccountSelect storeId={storeId} method="card" value={cardAccount} onChange={setCardAccount} label="Cuenta de la tarjeta" />}
              {amt(mixedTransfer) > 0 && <BankAccountSelect storeId={storeId} method="transfer" value={transferAccount} onChange={setTransferAccount} label="Cuenta de la transferencia" />}
            </div>
            <Summary currency={currency} paid={s.paid} pending={s.credit} change={hideCashReceived ? 0 : s.change} pendingLabel={canCredit ? 'Falta (queda al crédito)' : 'Falta por cobrar'} />
            {canCredit && s.credit > 0 && (
              <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-3" data-testid="mixed-credit">
                <p className="text-sm">Lo que falta (<b className="tabular">{formatMoney(s.credit, currency)}</b>) queda al crédito: elija el cliente. Si no, complete los montos.</p>
                <CustomerPicker storeId={storeId} currency={currency} value={customer} onChange={onCustomerChange} />
                {customer && (
                  <p className="text-sm">Crédito disponible:{' '}
                    <span className={exceeds ? 'font-semibold text-red-600' : 'font-semibold'}>{formatMoney(Math.max(available, 0), currency)}</span></p>
                )}
                <TextField label="Fecha de vencimiento" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} hint="Vacío = según los días de crédito del cliente." />
                {exceeds && canOverride && (
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5 size-4 accent-ink" checked={override} onChange={(e) => setOverride(e.target.checked)} />
                    Autorizo superar el límite de crédito (quedará registrado con mi usuario)
                  </label>
                )}
              </div>
            )}
          </div>
        )}

        {mode === 'credit' && (
          <div className="space-y-3">
            <div>
              <p className="mb-1.5 text-sm font-medium">Cliente</p>
              <CustomerPicker storeId={storeId} currency={currency} value={customer} onChange={onCustomerChange} />
            </div>
            {customer && (
              <p className="text-sm">
                Crédito disponible:{' '}
                <span className={exceeds ? 'font-semibold text-red-600' : 'font-semibold'}>{formatMoney(Math.max(available, 0), currency)}</span>
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField label="Abono inicial en efectivo (opcional)" inputMode="decimal" value={downPayment} onChange={(e) => setDownPayment(e.target.value)} placeholder="0.00" />
              <TextField label="Fecha de vencimiento" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} hint="Vacío = según los días de crédito del cliente." />
            </div>
            <Summary currency={currency} paid={s.paid} pending={s.credit} change={0} pendingLabel="Queda al crédito" />
            {exceeds && canOverride && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5 size-4 accent-ink" checked={override} onChange={(e) => setOverride(e.target.checked)} />
                Autorizo superar el límite de crédito (quedará registrado con mi usuario)
              </label>
            )}
          </div>
        )}

        {showNotes || notes ? (
          <TextAreaField label="Notas de la venta" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
        ) : (
          <button type="button" className="text-sm font-medium text-gray-600 underline" onClick={() => setShowNotes(true)}>Agregar una nota</button>
        )}
      </div>
    </Dialog>
  )
}

function QuickButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className={cn('rounded-lg border px-3 py-2 text-sm font-medium tabular', active ? 'border-ink bg-ink text-white' : 'border-line bg-white hover:border-gray-400')}>
      {children}
    </button>
  )
}

function Summary({ currency, paid, pending, change, pendingLabel }: { currency: string; paid: number; pending: number; change: number; pendingLabel: string }) {
  return (
    <div className="grid grid-cols-3 gap-2 rounded-xl bg-mist p-3 text-center">
      <div><p className="text-xs text-gray-600">Pagado</p><p className="font-bold tabular">{formatMoney(paid, currency)}</p></div>
      <div><p className="text-xs text-gray-600">{pendingLabel}</p><p className={cn('font-bold tabular', pending > 0 && 'text-amber-700')}>{formatMoney(pending, currency)}</p></div>
      <div><p className="text-xs text-gray-600">Vuelto</p><p className="font-bold tabular">{formatMoney(change, currency)}</p></div>
    </div>
  )
}

import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { ArrowDownCircle, ArrowUpCircle, CalendarCheck, ChevronLeft, ChevronRight, Landmark, LockKeyhole, Pencil, Plus, Save, Trash2, Unlock, Wallet } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { Dialog } from '@/components/ui/Dialog'
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field'
import { Table, TableWrap, Td, Th, Tr } from '@/components/ui/Table'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { CloseCashDialog, OpenCashDialog } from '@/features/pos/CashDialogs'
import { cashKey } from '@/features/pos/shared'
import { canCloseCash, cashOpenStatusKey, fetchCashOpenStatus, fetchMyCashSession, type CashSummary } from '@/features/pos/pos.service'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney } from '@/lib/format'
import { isValidAmount, newOpId, parseDecimal } from '@/lib/numbers'
import { cn } from '@/lib/cn'
import { depositCashToBank } from '@/features/banks/banks.service'
import { BankAccountSelect } from '@/features/banks/BankAccountSelect'
import { offlineSelling } from '@/desktop/offlineContext'
import { useConnection } from '@/desktop/connection'
import { fetchAllRegisters, fetchPermitsOverview, fetchSessions, permitCashOpen, permitsKey, registerCashMovement, revokeCashPermit, saveRegister, setMemberRegister, type SessionFilters } from './cash.service'
import { useListState } from '@/lib/useListState'

export function CashPage() {
  const store = useStore()
  const { can } = useAuth()
  const sym = store.currency_symbol
  const mine = useQuery({ queryKey: cashKey(store.store_id), queryFn: () => fetchMyCashSession(store.store_id) })
  const [dialog, setDialog] = useState<'open' | 'close' | 'income' | 'expense' | 'deposit' | null>(null)
  // La caja que se está cerrando: el diálogo sigue mostrando el resultado aunque la caja ya no esté abierta.
  const [closing, setClosing] = useState<CashSummary | null>(null)
  const canOperate = can({ anyOf: ['cash.operate', 'cash.manage'] })
  const s = mine.data
  const openStatus = useQuery({ queryKey: cashOpenStatusKey(store.store_id), queryFn: () => fetchCashOpenStatus(store.store_id),
    enabled: canOperate && mine.isSuccess && mine.data === null })
  useConnection() // vuelve a dibujar al cambiar la conexión
  const offline = offlineSelling(store.store_id)

  return (
    <>
      <PageHeader title="Caja" description={can('cash.manage') ? 'Su caja, el historial de todas las cajas y su administración.' : 'Su caja y el historial de sus cierres.'} />
      <Card className="mb-6 p-4">
        {mine.isLoading ? <Spinner /> : mine.error ? <Alert tone="error">{toUserMessage(mine.error)}</Alert> : !s ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-sm text-gray-600"><Wallet className="size-5" /> No tiene una caja abierta.</p>
            {canOperate && (openStatus.data?.can_open === false
              ? <span className="text-sm text-gray-600" data-testid="cash-admin-opens">La caja la abre el administrador.</span>
              : <Button icon={<Unlock className="size-4" />} onClick={() => setDialog('open')} disabled={openStatus.isLoading}>Abrir caja</Button>)}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="flex items-center gap-2 font-semibold"><Wallet className="size-5" /> {s.register_name} <Badge tone="success">Abierta</Badge></p>
                <p className="text-sm text-gray-500">Desde {formatDateTime(s.opened_at, store.timezone)}{s.opened_by_me === false && <span data-testid="cash-shared"> · abierta por {s.opened_by_name ?? 'el administrador'}</span>} · {s.sales_count} ventas</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" icon={<ArrowDownCircle className="size-4 text-emerald-600" />} onClick={() => setDialog('income')} data-testid="cash-in">Meter dinero</Button>
                <Button variant="secondary" icon={<ArrowUpCircle className="size-4 text-red-600" />} onClick={() => setDialog('expense')} data-testid="cash-out">Sacar dinero</Button>
                {!offline && can({ anyOf: ['banks.manage', 'cash.manage'] }) && (
                  <Button variant="secondary" icon={<Landmark className="size-4" />} onClick={() => setDialog('deposit')}>Depositar al banco</Button>
                )}
                {!offline && <Link to={`/caja/${s.session_id}`}><Button variant="secondary">Movimientos</Button></Link>}
                {canCloseCash(s) && <Button variant="dark" icon={<LockKeyhole className="size-4" />} onClick={() => { setClosing(s); setDialog('close') }}>Cerrar caja</Button>}
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4 lg:grid-cols-7">
              {([['Fondo inicial', s.opening_amount], ['Ventas efectivo', s.cash_sales], ['Abonos efectivo', s.cash_payments], ['Dinero metido', s.income], ['Dinero sacado', s.expense], ['Anulado de otros días', s.refunds], ['Efectivo esperado', s.expected_amount]] as const).map(([label, v], i) => (
                <div key={label} className={cn('rounded-lg border border-line p-2', i === 6 && 'border-ink bg-ink text-white')}>
                  <dt className={cn('text-xs', i === 6 ? 'text-white/70' : 'text-gray-500')}>{label}</dt>
                  <dd className="font-semibold tabular">{formatMoney(v, sym)}</dd>
                </div>
              ))}
            </dl>
            {s.offline && (
              <Alert tone="warning" data-testid="cash-offline-note">
                Sin internet: cifras calculadas en esta computadora{s.partial ? ' (solo incluyen lo hecho desde la última descarga)' : ''}. Lo que haga aquí se envía solo al volver la conexión y la nube calcula el cierre definitivo.
              </Alert>
            )}
            <p className="text-xs text-gray-500">No son efectivo: tarjeta {formatMoney(s.card_total, sym)} · transferencia {formatMoney(s.transfer_total, sym)} · crédito {formatMoney(s.credit_total, sym)}</p>
          </div>
        )}
      </Card>

      {offline ? (
        <Alert tone="info">El historial de cajas y la administración de cajas necesitan internet.</Alert>
      ) : (
        <>
          <SessionsHistory />
          {can('cash.manage') && <CashPermitsAdmin />}
          {can('cash.manage') && <RegistersAdmin />}
        </>
      )}

      {dialog === 'open' && <OpenCashDialog storeId={store.store_id} onClose={() => setDialog(null)} />}
      {dialog === 'close' && closing && <CloseCashDialog storeId={store.store_id} session={closing} currency={sym} timeZone={store.timezone} onClose={() => setDialog(null)} />}
      {dialog === 'deposit' && s && <DepositDialog storeId={store.store_id} available={s.expected_amount} currency={sym} onClose={() => setDialog(null)} />}
      {(dialog === 'income' || dialog === 'expense') && s && (
        <CashMovementDialog storeId={store.store_id} type={dialog} available={s.expected_amount} currency={sym} onClose={() => setDialog(null)} />
      )}
    </>
  )
}

function CashMovementDialog({ storeId, type, available, currency, onClose }: { storeId: string; type: 'income' | 'expense'; available: number; currency: string; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [fromProfit, setFromProfit] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [opId] = useState(newOpId)
  const a = parseDecimal(amount)
  // Sin internet no se puede elegir: queda «de la ganancia».
  const canChoose = type === 'expense' && !offlineSelling(storeId)
  const m = useSafeMutation({
    mutationFn: () => registerCashMovement(storeId, type, a as number, description.trim(), opId, fromProfit),
    onSuccess: () => {
      toast.success(type === 'income' ? 'Entrada de dinero registrada.' : 'Retiro registrado. Se descuenta de la caja y aparece al cerrarla.')
      void qc.invalidateQueries({ queryKey: cashKey(storeId) })
      void qc.invalidateQueries({ queryKey: ['cash-movements'] })
      void qc.invalidateQueries({ queryKey: ['cash-session'] })
      onClose()
    },
  })
  const submit = () => {
    if (a === null || Number.isNaN(a) || !(a > 0) || !isValidAmount(a, 2)) return setError('Indique un monto válido.')
    if (type === 'expense' && a > available) return setError(`No hay suficiente efectivo (disponible ${formatMoney(available, currency)}).`)
    if (description.trim().length < 3) return setError('Describa el motivo.')
    setError(null)
    m.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={m.isPending} title={type === 'income' ? 'Meter dinero a la caja' : 'Sacar dinero de la caja'}
      description={type === 'income' ? 'Dinero que entra a la gaveta y no es una venta ni un abono (p. ej. sencillo adicional).' : `Dinero que se saca de la gaveta (gastos, pagos, adelantos). Se descuenta de la caja y aparece con su motivo al cerrarla. Disponible: ${formatMoney(available, currency)}.`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={m.isPending}>Registrar</Button></>}>
      <div className="space-y-4">
        {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
        <TextField label="Monto" required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" autoFocus data-testid="cash-amount" />
        <div className="flex flex-wrap gap-2" aria-label="Montos rápidos">
          {[50, 100, 200, 500].map((v) => (
            <Button key={v} size="sm" variant="secondary" onClick={() => setAmount(String(v))}>{formatMoney(v, currency)}</Button>
          ))}
        </div>
        {canChoose && (
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">¿De dónde se descuenta?</legend>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup">
              {([[true, 'De la ganancia', 'Se resta de la ganancia del día.', 'withdraw-from-profit'],
                 [false, 'De lo vendido', 'Sale del dinero de las ventas. La ganancia no cambia.', 'withdraw-from-sales']] as const).map(([v, title, help, tid]) => (
                <button key={tid} type="button" role="radio" aria-checked={fromProfit === v} onClick={() => setFromProfit(v)} data-testid={tid}
                  className={cn('rounded-lg border p-3 text-left transition', fromProfit === v ? 'border-ink bg-ink text-white' : 'border-line bg-white hover:bg-mist')}>
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className={cn('block text-xs', fromProfit === v ? 'text-white/75' : 'text-gray-500')}>{help}</span>
                </button>
              ))}
            </div>
          </fieldset>
        )}
        <TextAreaField label="Motivo" required value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} placeholder={type === 'expense' ? 'Ej.: almuerzo, pago de flete, compra de bolsas' : 'Ej.: sencillo adicional'} data-testid="cash-reason" />
      </div>
    </Dialog>
  )
}

/** Efectivo que sale de la gaveta hacia una cuenta: baja la caja y sube el banco en una sola operación. */
function DepositDialog({ storeId, available, currency, onClose }: { storeId: string; available: number; currency: string; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [account, setAccount] = useState('')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [opId] = useState(newOpId)
  const a = parseDecimal(amount)
  const m = useSafeMutation({
    mutationFn: () => depositCashToBank(storeId, account, a as number, description.trim(), opId),
    onSuccess: () => {
      toast.success('Depósito registrado: salió de la caja y entró al banco.')
      void qc.invalidateQueries({ queryKey: cashKey(storeId) })
      void qc.invalidateQueries({ queryKey: ['cash-movements'] })
      void qc.invalidateQueries({ queryKey: ['cash-session'] })
      void qc.invalidateQueries({ queryKey: ['banks', storeId] })
      onClose()
    },
  })
  const submit = () => {
    if (!account) return setError('Elija la cuenta donde deposita.')
    if (a === null || Number.isNaN(a) || !(a > 0) || !isValidAmount(a, 2)) return setError('Indique un monto válido.')
    if (a > available) return setError(`No hay suficiente efectivo (disponible ${formatMoney(available, currency)}).`)
    setError(null)
    m.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={m.isPending} title="Depositar efectivo al banco"
      description={`Saca efectivo de su caja y lo suma a la cuenta. Disponible: ${formatMoney(available, currency)}.`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={m.isPending}>Registrar depósito</Button></>}>
      <div className="space-y-4">
        {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
        <BankAccountSelect storeId={storeId} method="transfer" value={account} onChange={setAccount} label="Cuenta donde deposita" anyAccount />
        <TextField label="Monto" required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" autoFocus data-testid="cash-amount" />
        <div className="flex flex-wrap gap-2" aria-label="Montos rápidos">
          {[50, 100, 200, 500].map((v) => (
            <Button key={v} size="sm" variant="secondary" onClick={() => setAmount(String(v))}>{formatMoney(v, currency)}</Button>
          ))}
        </div>
        <TextAreaField label="Nota (opcional)" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} placeholder="Ej.: n.º de boleta de depósito" />
      </div>
    </Dialog>
  )
}

function SessionsHistory() {
  const store = useStore()
  const navigate = useNavigate()
  const sym = store.currency_symbol
  const [status, setStatus] = useListState<SessionFilters['status']>('caja.estado', 'all')
  const [registerId, setRegisterId] = useListState('caja.registro', '')
  const [from, setFrom] = useListState('caja.desde', '')
  const [to, setTo] = useListState('caja.hasta', '')
  const [page, setPage] = useListState('caja.pagina', 0)
  const regs = useQuery({ queryKey: ['cash-registers-all', store.store_id], queryFn: () => fetchAllRegisters(store.store_id) })
  const filters: SessionFilters = { status, registerId, from, to, page, pageSize: 20 }
  const list = useQuery({ queryKey: ['cash-sessions', store.store_id, filters], queryFn: () => fetchSessions(store.store_id, filters, store.timezone), placeholderData: keepPreviousData })
  const total = list.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / 20))
  const reset = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(0) }
  return (
    <section className="mb-6">
      <h2 className="mb-3 text-lg font-semibold">Historial de cajas</h2>
      <Card className="mb-3 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <SelectField label="Estado" value={status} onChange={(e) => reset(setStatus)(e.target.value as SessionFilters['status'])}>
          <option value="all">Todas</option><option value="open">Abiertas</option><option value="closed">Cerradas</option>
        </SelectField>
        <SelectField label="Caja" value={registerId} onChange={(e) => reset(setRegisterId)(e.target.value)}>
          <option value="">Todas</option>{regs.data?.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </SelectField>
        <TextField label="Desde" type="date" value={from} onChange={(e) => reset(setFrom)(e.target.value)} />
        <TextField label="Hasta" type="date" value={to} onChange={(e) => reset(setTo)(e.target.value)} />
      </Card>
      <Card>
        {list.isLoading ? <Spinner className="m-6" /> : list.error ? <Alert tone="error" className="m-4">{toUserMessage(list.error)}</Alert> : total === 0 ? (
          <EmptyState icon={Wallet} title="Sin registros" description="No hay sesiones de caja con estos filtros." />
        ) : (
          <>
            <TableWrap>
              <Table>
                <thead><tr><Th>Caja</Th><Th>Cajero</Th><Th>Apertura</Th><Th>Cierre</Th><Th className="text-right">Esperado</Th><Th className="text-right">Contado</Th><Th className="text-right">Diferencia</Th></tr></thead>
                <tbody>
                  {list.data?.rows.map((r) => {
                    const diff = r.difference === null ? null : Number(r.difference)
                    return (
                      <Tr key={r.id} className="cursor-pointer" onClick={() => navigate(`/caja/${r.id}`)}>
                        <Td className="font-medium"><Link to={`/caja/${r.id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">{r.register_name}</Link></Td>
                        <Td>{r.opened_by_name}</Td>
                        <Td className="whitespace-nowrap text-gray-600">{formatDateTime(r.opened_at, store.timezone)}</Td>
                        <Td className="whitespace-nowrap">{r.status === 'open' ? <Badge tone="success">Abierta</Badge> : formatDateTime(r.closed_at, store.timezone)}</Td>
                        <Td className="whitespace-nowrap text-right tabular">{r.expected_amount === null ? '—' : formatMoney(r.expected_amount, sym)}</Td>
                        <Td className="whitespace-nowrap text-right tabular">{r.counted_amount === null ? '—' : formatMoney(r.counted_amount, sym)}</Td>
                        <Td className={cn('whitespace-nowrap text-right font-medium tabular', diff !== null && diff < 0 && 'text-red-600', diff !== null && diff > 0 && 'text-amber-700')}>
                          {diff === null ? '—' : diff === 0 ? 'Cuadra' : formatMoney(diff, sym)}
                        </Td>
                      </Tr>
                    )
                  })}
                </tbody>
              </Table>
            </TableWrap>
            <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm text-gray-600">
              <span>{total} sesiones</span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" aria-label="Página anterior" disabled={page === 0} onClick={() => setPage((x) => x - 1)} icon={<ChevronLeft className="size-4" />} />
                <span className="tabular">{page + 1} / {pages}</span>
                <Button size="sm" variant="secondary" aria-label="Página siguiente" disabled={page + 1 >= pages} onClick={() => setPage((x) => x + 1)} icon={<ChevronRight className="size-4" />} />
              </div>
            </div>
          </>
        )}
      </Card>
    </section>
  )
}

/** El administrador autoriza a un empleado a abrir la caja un día (y con qué fondo). */
function CashPermitsAdmin() {
  const store = useStore()
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const sym = store.currency_symbol
  const ov = useQuery({ queryKey: permitsKey(store.store_id), queryFn: () => fetchPermitsOverview(store.store_id) })
  const regs = useQuery({ queryKey: ['cash-registers-all', store.store_id], queryFn: () => fetchAllRegisters(store.store_id) })
  const [userId, setUserId] = useState('')
  const [date, setDate] = useState('')
  const [amount, setAmount] = useState('')
  const [error, setError] = useState<string | null>(null)
  const day = date || ov.data?.today || ''
  const a = amount.trim() === '' ? null : parseDecimal(amount)
  const refresh = () => void qc.invalidateQueries({ queryKey: permitsKey(store.store_id) })
  const add = useSafeMutation({
    mutationFn: () => permitCashOpen(store.store_id, userId, day, a),
    onSuccess: () => { toast.success('Autorización guardada.'); setAmount(''); refresh() },
  })
  const del = useSafeMutation({ mutationFn: (id: string) => revokeCashPermit(store.store_id, id), onSuccess: refresh })
  const assign = useSafeMutation({
    mutationFn: (v: { memberId: string; registerId: string | null }) => setMemberRegister(store.store_id, v.memberId, v.registerId),
    onSuccess: () => { toast.success('Caja asignada.'); refresh() },
  })
  const submit = () => {
    if (!userId) return setError('Elija el empleado.')
    if (!day) return setError('Elija el día.')
    if (a !== null && !isValidAmount(a, 2)) return setError('Fondo inicial no válido.')
    setError(null)
    add.mutate()
  }
  const activeRegs = (regs.data ?? []).filter((r) => r.active)
  return (
    <section className="mb-6" data-testid="cash-permits">
      <h2 className="mb-1 text-lg font-semibold">Quién abre la caja</h2>
      <p className="mb-3 text-sm text-gray-600">La caja la abre y la cierra el administrador; mientras está abierta, todos venden en ella. Si un día no viene, autorice a un empleado para abrirla ese día.</p>
      <Card className="p-4">
        {ov.isLoading ? <Spinner /> : ov.error ? <Alert tone="error">{toUserMessage(ov.error)}</Alert> : (
          <div className="space-y-4">
            {(error || add.error || del.error || assign.error) && <Alert tone="error">{error ?? toUserMessage(add.error ?? del.error ?? assign.error)}</Alert>}
            <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto_auto] sm:items-end">
              <SelectField label="Empleado" value={userId} onChange={(e) => setUserId(e.target.value)} data-testid="permit-user">
                <option value="">Elija…</option>
                {ov.data?.members.map((m) => <option key={m.user_id} value={m.user_id}>{m.name ?? 'Usuario'}</option>)}
              </SelectField>
              <TextField label="Día" type="date" value={day} min={ov.data?.today} onChange={(e) => setDate(e.target.value)} data-testid="permit-date" />
              <TextField label="Fondo inicial (opcional)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Lo pone él" data-testid="permit-amount" />
              <Button icon={<CalendarCheck className="size-4" />} onClick={submit} loading={add.isPending} data-testid="permit-save">Autorizar</Button>
            </div>
            {(ov.data?.permits.length ?? 0) === 0 ? <p className="text-sm text-gray-500">No hay empleados autorizados para hoy ni para los próximos días.</p> : (
              <ul className="divide-y divide-line rounded-lg border border-line" data-testid="permit-list">
                {ov.data?.permits.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <span><span className="font-medium">{p.user_name}</span> · {p.work_date === ov.data?.today ? 'hoy' : p.work_date.split('-').reverse().join('/')}
                      {' · '}{p.opening_amount === null ? 'fondo a su criterio' : `fondo ${formatMoney(p.opening_amount, sym)}`}
                      {p.used && <Badge tone="success" className="ml-2">Ya abrió</Badge>}</span>
                    {!p.used && <Button size="sm" variant="ghost" aria-label={`Quitar autorización de ${p.user_name ?? ''}`} icon={<Trash2 className="size-4 text-red-600" />}
                      onClick={() => del.mutate(p.id)} loading={del.isPending && del.variables === p.id} />}
                  </li>
                ))}
              </ul>
            )}
            {activeRegs.length > 1 && can('users.manage') && (
              <div data-testid="member-registers">
                <h3 className="mb-1 text-sm font-semibold">Con varias cajas: en cuál trabaja cada uno</h3>
                <ul className="divide-y divide-line rounded-lg border border-line">
                  {ov.data?.members.map((m) => (
                    <li key={m.member_id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                      <span>{m.name}</span>
                      <select aria-label={`Caja de ${m.name ?? ''}`} className="h-9 rounded-md border border-line px-2" value={m.cash_register_id ?? ''}
                        onChange={(e) => assign.mutate({ memberId: m.member_id, registerId: e.target.value || null })}>
                        <option value="">La que esté abierta</option>
                        {activeRegs.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </select>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Card>
    </section>
  )
}

function RegistersAdmin() {
  const store = useStore()
  const regs = useQuery({ queryKey: ['cash-registers-all', store.store_id], queryFn: () => fetchAllRegisters(store.store_id) })
  const [editing, setEditing] = useState<{ id: string | null; name: string; active: boolean } | null>(null)
  return (
    <section>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-semibold">Cajas registradoras</h2>
        <Button size="sm" variant="secondary" icon={<Plus className="size-4" />} onClick={() => setEditing({ id: null, name: '', active: true })}>Nueva caja</Button>
      </div>
      <Card>
        {regs.isLoading ? <Spinner className="m-6" /> : regs.error ? <Alert tone="error" className="m-4">{toUserMessage(regs.error)}</Alert> : (
          <ul className="divide-y divide-line">
            {regs.data?.map((r) => (
              <li key={r.id} className="flex items-center justify-between px-4 py-3 text-sm">
                <span className="font-medium">{r.name} {!r.active && <Badge className="ml-1">Inactiva</Badge>}</span>
                <Button size="sm" variant="ghost" aria-label={`Editar ${r.name}`} icon={<Pencil className="size-4" />} onClick={() => setEditing({ id: r.id, name: r.name, active: r.active })} />
              </li>
            ))}
          </ul>
        )}
      </Card>
      {editing && <RegisterDialog storeId={store.store_id} initial={editing} onClose={() => setEditing(null)} />}
    </section>
  )
}

function RegisterDialog({ storeId, initial, onClose }: { storeId: string; initial: { id: string | null; name: string; active: boolean }; onClose: () => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState(initial.name)
  const [active, setActive] = useState(initial.active)
  const [error, setError] = useState<string | null>(null)
  const m = useSafeMutation({
    mutationFn: () => saveRegister(storeId, initial.id, name, active),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['cash-registers-all', storeId] })
      void qc.invalidateQueries({ queryKey: ['cash-registers', storeId] })
      onClose()
    },
  })
  const submit = () => {
    if (name.trim().length < 2 || name.trim().length > 60) return setError('Nombre entre 2 y 60 caracteres.')
    setError(null)
    m.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={m.isPending} size="sm" title={initial.id ? 'Editar caja' : 'Nueva caja'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={m.isPending} icon={<Save className="size-4" />}>Guardar</Button></>}>
      <div className="space-y-4">
        {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
        <TextField label="Nombre" required value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
        {initial.id && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-ink" checked={active} onChange={(e) => setActive(e.target.checked)} /> Caja activa
          </label>
        )}
      </div>
    </Dialog>
  )
}

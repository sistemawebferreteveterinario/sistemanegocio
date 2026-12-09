import { useDeferredValue, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Banknote, Check, CheckCircle2, HandCoins, Package, Pencil, Plus, Trash2, Undo2, UserPlus, Users } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { Dialog } from '@/components/ui/Dialog'
import { SelectField, TextField } from '@/components/ui/Field'
import { useToast } from '@/components/ui/toastContext'
import { useStore } from '@/features/auth/useAuth'
import { searchPosProducts, type PosProduct } from '@/features/pos/pos.service'
import { offlineStoreId } from '@/desktop/offlineContext'
import { cashKey } from '@/features/pos/shared'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { toUserMessage } from '@/lib/errors'
import { formatDate, formatDateTime, formatMoney, formatQty } from '@/lib/format'
import { isValidAmount, newOpId, parseDecimal } from '@/lib/numbers'
import { cn } from '@/lib/cn'
import { lastDays, netPay, PERIOD_LABEL, suggestedGross, type PayPeriod } from './employeeMath'
import {
  employeesKey, fetchEmployeesOverview, payEmployee, saveEmployee, setAttendance, takeCash, takeProduct, voidCash, myChargesKey, type Employee, type EmployeesOverview,
} from './employees.service'

type DialogState =
  | { kind: 'edit'; employee: Employee | null }
  | { kind: 'product'; employee: Employee }
  | { kind: 'cash'; employee: Employee }
  | { kind: 'pay'; employee: Employee }
  | null

/** Empleados: asistencia, lo que llevan (productos y dinero) y su pago. */
export function EmployeesPage() {
  const store = useStore()
  const sym = store.currency_symbol
  const offline = !!offlineStoreId()
  const [dialog, setDialog] = useState<DialogState>(null)
  const q = useQuery({ queryKey: employeesKey(store.store_id), queryFn: () => fetchEmployeesOverview(store.store_id), enabled: !offline })
  const list = q.data?.employees ?? []
  const active = list.filter((e) => e.active)
  const inactive = list.filter((e) => !e.active)

  return (
    <div>
      <PageHeader title="Empleados" description="Marque los días que vino, lo que lleva (productos o dinero) y páguele: se le descuenta solo."
        actions={<Button icon={<UserPlus className="size-4" />} onClick={() => setDialog({ kind: 'edit', employee: null })} disabled={offline} data-testid="employee-new">Agregar empleado</Button>} />
      {offline && <Alert tone="info">Para manejar empleados se necesita internet.</Alert>}
      {q.isLoading && <Spinner className="m-6" />}
      {q.error && <Alert tone="error">{toUserMessage(q.error)}</Alert>}
      {q.data && list.length === 0 && (
        <Card><EmptyState icon={Users} title="Todavía no hay empleados" description="Agregue a quienes le ayudan, con lo que les paga por día, semana o mes."
          action={<Button icon={<UserPlus className="size-4" />} onClick={() => setDialog({ kind: 'edit', employee: null })}>Agregar empleado</Button>} /></Card>
      )}
      <div className="space-y-4">
        {active.map((e) => <EmployeeCard key={e.id} e={e} today={q.data!.today} sym={sym} onDialog={setDialog} />)}
      </div>
      {inactive.length > 0 && (
        <div className="mt-6">
          <p className="mb-2 text-sm font-semibold text-gray-500">Inactivos</p>
          <div className="flex flex-wrap gap-2">
            {inactive.map((e) => <Button key={e.id} size="sm" variant="secondary" icon={<Pencil className="size-3.5" />} onClick={() => setDialog({ kind: 'edit', employee: e })}>{e.full_name}</Button>)}
          </div>
        </div>
      )}
      {dialog?.kind === 'edit' && <EmployeeDialog employee={dialog.employee} users={q.data?.users ?? []} taken={list.filter((x) => x.user_id && x.id !== dialog.employee?.id).map((x) => x.user_id!)} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'product' && <ProductDialog employee={dialog.employee} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'cash' && <CashDialog employee={dialog.employee} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'pay' && <PayDialog employee={dialog.employee} onClose={() => setDialog(null)} />}
    </div>
  )
}

function useRefresh() {
  const qc = useQueryClient()
  const store = useStore()
  return () => {
    void qc.invalidateQueries({ queryKey: employeesKey(store.store_id) })
    void qc.invalidateQueries({ queryKey: myChargesKey(store.store_id) })
    void qc.invalidateQueries({ queryKey: cashKey(store.store_id) })
    void qc.invalidateQueries({ queryKey: ['cash-session'] })
    void qc.invalidateQueries({ queryKey: ['cash-movements'] })
    void qc.invalidateQueries({ queryKey: ['dashboard'] })
    void qc.invalidateQueries({ queryKey: ['withdrawals'] })
  }
}

function EmployeeCard({ e, today, sym, onDialog }: { e: Employee; today: string; sym: string; onDialog: (d: DialogState) => void }) {
  const store = useStore()
  const toast = useToast()
  const refresh = useRefresh()
  const [open, setOpen] = useState(false)
  const gross = suggestedGross(e.pay_period, e.pay_amount, e.pending_days)
  const net = netPay(gross, e.pending_products, e.pending_cash)
  const days = new Map(e.attendance.map((a) => [a.date, a.paid]))
  const mark = useSafeMutation({
    mutationFn: (v: { date: string; present: boolean }) => setAttendance(store.store_id, e.id, v.date, v.present),
    onSuccess: (_d, v) => { refresh(); if (v.date === today) toast.success(v.present ? `${e.full_name}: vino hoy.` : `${e.full_name}: se quitó el día de hoy.`) },
  })
  const undo = useSafeMutation({
    mutationFn: (chargeId: string) => voidCash(store.store_id, chargeId),
    onSuccess: () => { refresh(); toast.success('Dinero devuelto a la caja.') },
  })
  const pending = e.pending_products + e.pending_cash
  return (
    <Card className="p-4" data-testid="employee-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-lg font-bold">{e.full_name}</p>
          <p className="text-sm text-gray-500">{formatMoney(e.pay_amount, sym)} {PERIOD_LABEL[e.pay_period]}{e.phone ? ` · ${e.phone}` : ''}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant={e.came_today ? 'dark' : 'secondary'} icon={e.came_today ? <CheckCircle2 className="size-4 text-brand" /> : <Check className="size-4" />}
            loading={mark.isPending && mark.variables?.date === today} onClick={() => mark.mutate({ date: today, present: !e.came_today })}
            disabled={e.came_today && days.get(today) === true} data-testid="employee-came-today">
            {e.came_today ? 'Vino hoy' : 'Marcar: vino hoy'}
          </Button>
          <Button variant="secondary" icon={<Package className="size-4" />} onClick={() => onDialog({ kind: 'product', employee: e })} data-testid="employee-product">Llevó producto</Button>
          <Button variant="secondary" icon={<Banknote className="size-4" />} onClick={() => onDialog({ kind: 'cash', employee: e })} data-testid="employee-cash">Sacó dinero</Button>
          <Button icon={<HandCoins className="size-4" />} onClick={() => onDialog({ kind: 'pay', employee: e })} disabled={e.pending_days === 0 && pending === 0} data-testid="employee-pay">Pagar</Button>
          <Button variant="ghost" icon={<Pencil className="size-4" />} onClick={() => onDialog({ kind: 'edit', employee: e })} aria-label={`Editar a ${e.full_name}`} />
        </div>
      </div>
      {mark.error && <Alert tone="error" className="mt-3">{toUserMessage(mark.error)}</Alert>}
      {undo.error && <Alert tone="error" className="mt-3">{toUserMessage(undo.error)}</Alert>}

      <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="employee-totals">
        <Stat label="Días sin pagar" value={formatQty(e.pending_days)} hint={e.pay_period === 'day' ? `Salario ${formatMoney(gross, sym)}` : `Pago ${PERIOD_LABEL[e.pay_period]} ${formatMoney(e.pay_amount, sym)}`} />
        <Stat label="Llevó en productos" value={formatMoney(e.pending_products, sym)} />
        <Stat label="Sacó en dinero" value={formatMoney(e.pending_cash, sym)} />
        <Stat label="Le toca" value={formatMoney(net, sym)} dark warn={net < 0} hint={net < 0 ? 'Lo que llevó es más que el salario' : 'Salario − lo que llevó'} />
      </dl>

      <div className="mt-4">
        <p className="mb-1.5 text-xs font-medium text-gray-500">Días que vino (toque un día para marcarlo o quitarlo)</p>
        <div className="flex flex-wrap gap-1.5" data-testid="employee-days">
          {lastDays(today, 14).map((d) => {
            const paid = days.get(d)
            const came = paid !== undefined
            return (
              <button key={d} type="button" disabled={paid === true || mark.isPending} onClick={() => mark.mutate({ date: d, present: !came })}
                title={paid ? 'Pagado' : came ? 'Vino (toque para quitar)' : 'No vino (toque para marcar)'}
                className={cn('min-w-14 rounded-lg border px-2 py-1 text-center text-xs leading-tight transition',
                  paid ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : came ? 'border-ink bg-ink text-white' : 'border-line bg-white text-gray-500 hover:bg-mist')}>
                <span className="block font-semibold">{formatDate(d, store.timezone).replace(/ de \d{4}$/, '').replace(/ \d{4}$/, '')}</span>
                <span className="block">{paid ? 'pagado' : came ? 'vino' : '—'}</span>
              </button>
            )
          })}
        </div>
      </div>

      {(e.charges.length > 0 || e.payments.length > 0) && (
        <button type="button" className="mt-3 text-sm font-medium text-graphite underline" onClick={() => setOpen((v) => !v)} data-testid="employee-detail-toggle">
          {open ? 'Ocultar detalle' : `Ver detalle (${e.charges.length} sin pagar · ${e.payments.length} pagos)`}
        </button>
      )}
      {open && (
        <div className="mt-3 grid gap-4 lg:grid-cols-2" data-testid="employee-detail">
          <div>
            <p className="mb-1 text-sm font-semibold">Lo que lleva sin pagar</p>
            {e.charges.length === 0 ? <p className="text-sm text-gray-500">Nada.</p> : (
              <ul className="divide-y divide-line rounded-lg border border-line text-sm">
                {e.charges.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="min-w-0">
                      <Badge tone={c.kind === 'cash' ? 'warning' : 'neutral'}>{c.kind === 'cash' ? 'Dinero' : 'Producto'}</Badge>{' '}
                      {c.description}{' '}
                      {c.sale_id && <Link to={`/ventas/${c.sale_id}`} className="text-xs text-gray-500 underline">{c.invoice_code}</Link>}
                      {c.sale_voided && <span className="text-xs text-red-600"> (venta anulada: no se cobra)</span>}
                      <span className="block text-xs text-gray-500">{formatDateTime(c.at, store.timezone)}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      <span className="tabular font-medium">{formatMoney(c.amount, sym)}</span>
                      {c.kind === 'cash' && (
                        <Button size="sm" variant="ghost" icon={<Undo2 className="size-3.5" />} loading={undo.isPending && undo.variables === c.id}
                          onClick={() => { if (window.confirm('¿Devolver este dinero a la caja? Se quita de lo que sacó.')) undo.mutate(c.id) }}>Devolver</Button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <p className="mb-1 text-sm font-semibold">Últimos pagos</p>
            {e.payments.length === 0 ? <p className="text-sm text-gray-500">Todavía no se le ha pagado.</p> : (
              <ul className="divide-y divide-line rounded-lg border border-line text-sm">
                {e.payments.map((p) => (
                  <li key={p.id} className="px-3 py-2">
                    <span className="flex justify-between gap-2"><span>{formatDateTime(p.at, store.timezone)} · {p.days} {p.days === 1 ? 'día' : 'días'}</span><b className="tabular">{formatMoney(p.net, sym)}</b></span>
                    <span className="block text-xs text-gray-500">Salario {formatMoney(p.gross, sym)} − productos {formatMoney(p.products, sym)} − dinero {formatMoney(p.cash, sym)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Card>
  )
}

function Stat({ label, value, hint, dark, warn }: { label: string; value: string; hint?: string; dark?: boolean; warn?: boolean }) {
  return (
    <div className={cn('rounded-lg border px-3 py-2', dark ? 'border-ink bg-ink text-white' : 'border-line bg-white')}>
      <dt className={cn('text-xs', dark ? 'text-white/70' : 'text-gray-500')}>{label}</dt>
      <dd className={cn('text-lg font-bold tabular', warn && 'text-amber-300')}>{value}</dd>
      {hint && <dd className={cn('text-xs', dark ? 'text-white/70' : 'text-gray-500')}>{hint}</dd>}
    </div>
  )
}

// ---------------------------------------------------------------- Ficha
function EmployeeDialog({ employee, users, taken, onClose }: { employee: Employee | null; users: EmployeesOverview['users']; taken: string[]; onClose: () => void }) {
  const store = useStore()
  const toast = useToast()
  const refresh = useRefresh()
  const [name, setName] = useState(employee?.full_name ?? '')
  const [phone, setPhone] = useState(employee?.phone ?? '')
  const [period, setPeriod] = useState<PayPeriod>(employee?.pay_period ?? 'day')
  const [amount, setAmount] = useState(employee ? String(employee.pay_amount) : '')
  const [active, setActive] = useState(employee?.active ?? true)
  const [userId, setUserId] = useState(employee?.user_id ?? '')
  const [error, setError] = useState<string | null>(null)
  const a = parseDecimal(amount)
  const m = useSafeMutation({
    mutationFn: () => saveEmployee(store.store_id, employee?.id ?? null, { full_name: name, phone, pay_period: period, pay_amount: a as number, active, user_id: userId || null }),
    onSuccess: () => { refresh(); toast.success(employee ? 'Empleado guardado.' : 'Empleado agregado.'); onClose() },
  })
  const submit = () => {
    if (name.trim().length < 2) return setError('Escriba el nombre.')
    if (a === null || Number.isNaN(a) || a < 0 || !isValidAmount(a, 2)) return setError('Escriba cuánto le paga.')
    setError(null); m.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={m.isPending} title={employee ? `Editar · ${employee.full_name}` : 'Agregar empleado'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={m.isPending} data-testid="employee-save">Guardar</Button></>}>
      <div className="space-y-4">
        {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
        <TextField label="Nombre" required value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoFocus data-testid="employee-name" />
        <TextField label="Teléfono" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={25} placeholder="Opcional" inputMode="tel" />
        <div className="grid grid-cols-2 gap-3">
          <SelectField label="Le paga" value={period} onChange={(e) => setPeriod(e.target.value as PayPeriod)} data-testid="employee-period">
            <option value="day">Por día</option>
            <option value="week">Por semana</option>
            <option value="month">Por mes</option>
          </SelectField>
          <TextField label="Monto" required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" data-testid="employee-amount" />
        </div>
        <p className="text-xs text-gray-500">{period === 'day' ? 'Al pagar se cuentan los días que vino × este monto.' : 'Al pagar se sugiere este monto; usted puede cambiarlo si faltó días.'}</p>
        <SelectField label="Su usuario en el sistema (opcional)" value={userId} onChange={(e) => setUserId(e.target.value)} data-testid="employee-user"
          hint="Con su usuario y el permiso «Anotar lo que yo llevo», él mismo anota lo que lleva. No puede borrarlo.">
          <option value="">— Sin usuario —</option>
          {users.filter((u) => !taken.includes(u.user_id)).map((u) => <option key={u.user_id} value={u.user_id}>{u.name ?? 'Usuario'}</option>)}
        </SelectField>
        {employee && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="size-4 accent-[#171717]" /> Sigue trabajando (activo)</label>
        )}
      </div>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Llevó producto
interface Line { product: PosProduct; unitId: string; qty: string }

export function ProductDialog({ employee, onClose }: { employee: Pick<Employee, 'id' | 'full_name'>; onClose: () => void }) {
  const store = useStore()
  const toast = useToast()
  const refresh = useRefresh()
  const sym = store.currency_symbol
  const [search, setSearch] = useState('')
  const deferred = useDeferredValue(search)
  const [lines, setLines] = useState<Line[]>([])
  const [opId] = useState(newOpId)
  const [error, setError] = useState<string | null>(null)
  const results = useQuery({ queryKey: ['employee-products', store.store_id, deferred], queryFn: () => searchPosProducts(store.store_id, deferred), enabled: deferred.trim().length > 0 })
  const priced = lines.map((l) => {
    const u = l.product.presentations.find((p) => p.id === l.unitId)!
    const q = parseDecimal(l.qty)
    return { ...l, unit: u, q, total: q !== null && !Number.isNaN(q) ? Math.round(q * u.price * 100) / 100 : 0 }
  })
  const total = priced.reduce((a, l) => a + l.total, 0)
  const m = useSafeMutation({
    mutationFn: () => takeProduct(store.store_id, employee.id, opId, priced.map((l) => ({ product_unit_id: l.unitId, quantity: l.q as number }))),
    onSuccess: () => { refresh(); toast.success(`Anotado a ${employee.full_name}: ${formatMoney(total, sym)}. Se le descuenta al pagarle.`); onClose() },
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
    setError(null); m.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={m.isPending} size="lg" title={`Llevó producto · ${employee.full_name}`}
      description="Se registra como una venta (baja el inventario y su ganancia cuenta normal). El monto se le descuenta al pagarle. La caja debe estar abierta."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={m.isPending} data-testid="employee-product-save">Anotar {formatMoney(total, sym)}</Button></>}>
      <div className="space-y-4">
        {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
        <TextField label="Buscar producto" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nombre o código" autoFocus data-testid="employee-product-search" />
        {deferred.trim() && (
          <div className="max-h-48 overflow-y-auto rounded-lg border border-line">
            {results.isLoading ? <Spinner className="m-3" /> : (results.data ?? []).length === 0 ? <p className="p-3 text-sm text-gray-500">Sin resultados.</p> : (
              <ul className="divide-y divide-line text-sm">
                {(results.data ?? []).map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => add(p)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-mist" data-testid="employee-product-result">
                      <span className="min-w-0 truncate font-medium">{p.name}</span>
                      <span className="shrink-0 text-gray-500">{formatMoney(p.presentations.find((x) => x.isBase)?.price ?? p.presentations[0]!.price, sym)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {priced.length > 0 && (
          <ul className="divide-y divide-line rounded-lg border border-line" data-testid="employee-product-lines">
            {priced.map((l, i) => (
              <li key={i} className="flex flex-wrap items-end gap-2 px-3 py-2">
                <p className="w-full text-sm font-semibold">{l.product.name}</p>
                <TextField label="Cantidad" className="w-24" inputMode="decimal" value={l.qty} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)))} />
                {l.product.presentations.length > 1 && (
                  <SelectField label="Presentación" className="w-40" value={l.unitId} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, unitId: e.target.value } : x)))}>
                    {l.product.presentations.map((p) => <option key={p.id} value={p.id}>{p.name} · {formatMoney(p.price, sym)}</option>)}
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

// ---------------------------------------------------------------- Sacó dinero
export function CashDialog({ employee, onClose }: { employee: Pick<Employee, 'id' | 'full_name'>; onClose: () => void }) {
  const store = useStore()
  const toast = useToast()
  const refresh = useRefresh()
  const sym = store.currency_symbol
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [opId] = useState(newOpId)
  const [error, setError] = useState<string | null>(null)
  const a = parseDecimal(amount)
  const m = useSafeMutation({
    mutationFn: () => takeCash(store.store_id, employee.id, opId, a as number, reason),
    onSuccess: () => { refresh(); toast.success(`Anotado a ${employee.full_name}: ${formatMoney(a ?? 0, sym)}. Se le descuenta al pagarle.`); onClose() },
  })
  const submit = () => {
    if (a === null || Number.isNaN(a) || !(a > 0) || !isValidAmount(a, 2)) return setError('Indique un monto válido.')
    setError(null); m.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={m.isPending} title={`Sacó dinero · ${employee.full_name}`}
      description="Sale de la caja y se le descuenta al pagarle. La caja debe estar abierta."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={m.isPending} data-testid="employee-cash-save">Anotar</Button></>}>
      <div className="space-y-4">
        {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
        <TextField label="Monto" required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" autoFocus data-testid="employee-cash-amount" />
        <div className="flex flex-wrap gap-2">
          {[20, 50, 100, 200].map((v) => <Button key={v} size="sm" variant="secondary" onClick={() => setAmount(String(v))}>{formatMoney(v, sym)}</Button>)}
        </div>
        <TextField label="Para qué (opcional)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Ej.: pasaje, almuerzo" data-testid="employee-cash-reason" />
      </div>
    </Dialog>
  )
}

// ---------------------------------------------------------------- Pagar
function PayDialog({ employee: e, onClose }: { employee: Employee; onClose: () => void }) {
  const store = useStore()
  const toast = useToast()
  const refresh = useRefresh()
  const sym = store.currency_symbol
  const [gross, setGross] = useState(String(suggestedGross(e.pay_period, e.pay_amount, e.pending_days)))
  const [opId] = useState(newOpId)
  const [error, setError] = useState<string | null>(null)
  const g = parseDecimal(gross)
  const net = g !== null && !Number.isNaN(g) ? netPay(g, e.pending_products, e.pending_cash) : null
  const m = useSafeMutation({
    mutationFn: () => payEmployee(store.store_id, e.id, opId, g as number, ''),
    onSuccess: () => { refresh(); toast.success(`Pago registrado: entregue ${formatMoney(net ?? 0, sym)} a ${e.full_name}.`); onClose() },
  })
  const submit = () => {
    if (g === null || Number.isNaN(g) || g < 0 || !isValidAmount(g, 2)) return setError('Indique el salario.')
    if (net !== null && net < 0) return setError('Lo que llevó es más que el salario. Espere a pagarle más días o aumente el salario.')
    setError(null); m.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={m.isPending} title={`Pagar · ${e.full_name}`}
      description="Lo que se le entrega sale de la caja. El salario completo se resta de la ganancia de hoy."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={m.isPending} data-testid="employee-pay-save">Pagar {formatMoney(Math.max(net ?? 0, 0), sym)}</Button></>}>
      <div className="space-y-4">
        {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
        <p className="text-sm">Vino <b>{e.pending_days} {e.pending_days === 1 ? 'día' : 'días'}</b> sin pagar · {formatMoney(e.pay_amount, sym)} {PERIOD_LABEL[e.pay_period]}.</p>
        <TextField label="Salario" required inputMode="decimal" value={gross} onChange={(x) => setGross(x.target.value)} data-testid="employee-pay-gross"
          hint={e.pay_period === 'day' ? `${e.pending_days} × ${formatMoney(e.pay_amount, sym)}` : 'Puede cambiarlo si faltó días'} />
        <dl className="space-y-1 rounded-lg border border-line p-3 text-sm" data-testid="employee-pay-breakdown">
          <div className="flex justify-between"><dt>Salario</dt><dd className="tabular">{formatMoney(g ?? 0, sym)}</dd></div>
          <div className="flex justify-between text-red-700"><dt>− Productos que llevó</dt><dd className="tabular">{formatMoney(e.pending_products, sym)}</dd></div>
          <div className="flex justify-between text-red-700"><dt>− Dinero que sacó</dt><dd className="tabular">{formatMoney(e.pending_cash, sym)}</dd></div>
          <div className="flex justify-between border-t border-line pt-1 text-base font-bold"><dt>Se le entrega</dt><dd className="tabular">{formatMoney(net ?? 0, sym)}</dd></div>
        </dl>
        <p className="flex items-center gap-1 text-xs text-gray-500"><Plus className="size-3" /> Los días, productos y dinero quedan marcados como pagados.</p>
      </div>
    </Dialog>
  )
}

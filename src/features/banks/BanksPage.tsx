import { useState } from 'react'
import { Link } from 'react-router-dom'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownCircle, ArrowUpCircle, ChevronLeft, ChevronRight, Download, Landmark, Pencil, Plus, Save, Star } from 'lucide-react'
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
import { downloadCsv, toCsv } from '@/features/reports/csv'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney } from '@/lib/format'
import { isValidAmount, newOpId, parseDecimal } from '@/lib/numbers'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { cn } from '@/lib/cn'
import {
  BANK_MOVEMENT_LABEL, banksKey, fetchBankMovements, fetchBankSummary, registerBankMovement, saveBankAccount, saveDefaultAccounts,
  type BankAccountSummary, type ManualType, type MovementFilters,
} from './banks.service'

export function BanksPage() {
  const store = useStore()
  const { can } = useAuth()
  const sym = store.currency_symbol
  const canManage = can('banks.manage')
  const summary = useQuery({ queryKey: [...banksKey(store.store_id), 'summary'], queryFn: () => fetchBankSummary(store.store_id) })
  const [editing, setEditing] = useState<BankAccountSummary | 'new' | null>(null)
  const [moving, setMoving] = useState<{ account: BankAccountSummary; dir: 'in' | 'out' } | null>(null)
  const accounts = summary.data ?? []
  const active = accounts.filter((a) => a.active)
  const total = active.reduce((t, a) => t + a.balance, 0)

  return (
    <>
      <PageHeader title="Bancos"
        description="Lo cobrado con tarjeta o transferencia entra aquí, no a la caja. También registre depósitos, retiros y comisiones."
        actions={canManage && <Button icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>Nueva cuenta</Button>} />

      {summary.isLoading ? <Spinner className="m-6" /> : summary.error ? <Alert tone="error">{toUserMessage(summary.error)}</Alert> : accounts.length === 0 ? (
        <Card>
          <EmptyState icon={Landmark} title="Aún no hay cuentas bancarias"
            description="Registre la cuenta donde le depositan los pagos con tarjeta y transferencia. Sin una cuenta no se pueden cobrar ventas con esos medios."
            action={canManage ? <Button icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>Registrar cuenta</Button> : undefined} />
        </Card>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-semibold">Cuentas</h2>
            <p className="text-sm text-gray-600">Saldo total en bancos: <span className="font-bold text-ink tabular">{formatMoney(total, sym)}</span></p>
          </div>
          <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {accounts.map((a) => (
              <Card key={a.id} className={cn('flex flex-col p-4', !a.active && 'opacity-60')}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{a.name}</p>
                    <p className="truncate text-sm text-gray-500">{a.bank_name}{a.account_number ? ` · ${a.account_number}` : ''}</p>
                  </div>
                  {canManage && <Button size="sm" variant="ghost" aria-label={`Editar ${a.name}`} icon={<Pencil className="size-4" />} onClick={() => setEditing(a)} />}
                </div>
                <p className="mt-3 text-2xl font-bold tabular">{formatMoney(a.balance, sym)}</p>
                <p className="text-xs text-gray-500">Este mes: <span className="text-emerald-700">+{formatMoney(a.month_in, sym)}</span> · <span className="text-red-600">−{formatMoney(a.month_out, sym)}</span></p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {!a.active && <Badge>Inactiva</Badge>}
                  {a.accepts_card && <Badge tone={a.is_default_card ? 'brand' : 'neutral'}>{a.is_default_card && <Star className="size-3" aria-hidden="true" />}Tarjeta</Badge>}
                  {a.accepts_transfer && <Badge tone={a.is_default_transfer ? 'brand' : 'neutral'}>{a.is_default_transfer && <Star className="size-3" aria-hidden="true" />}Transferencia</Badge>}
                </div>
                {canManage && a.active && (
                  <div className="mt-auto flex flex-wrap gap-2 pt-3">
                    <Button size="sm" variant="secondary" icon={<ArrowDownCircle className="size-4 text-emerald-600" />} onClick={() => setMoving({ account: a, dir: 'in' })}>Entrada</Button>
                    <Button size="sm" variant="secondary" icon={<ArrowUpCircle className="size-4 text-red-600" />} onClick={() => setMoving({ account: a, dir: 'out' })}>Salida</Button>
                  </div>
                )}
              </Card>
            ))}
          </div>
          {canManage && active.length > 1 && <DefaultsCard accounts={active} />}
          <MovementsSection accounts={accounts} />
        </>
      )}
      <p className="mt-4 text-xs text-gray-500">¿Sacó efectivo de la gaveta para depositarlo? Regístrelo desde <Link to="/caja" className="underline">Caja → Depositar al banco</Link>: baja la caja y sube el banco en un solo paso.</p>

      {editing && <AccountDialog storeId={store.store_id} account={editing === 'new' ? null : editing} currency={sym} onClose={() => setEditing(null)} />}
      {moving && <ManualMovementDialog storeId={store.store_id} account={moving.account} dir={moving.dir} currency={sym} onClose={() => setMoving(null)} />}
    </>
  )
}

function DefaultsCard({ accounts }: { accounts: BankAccountSummary[] }) {
  const store = useStore()
  const qc = useQueryClient()
  const toast = useToast()
  const [card, setCard] = useState(accounts.find((a) => a.is_default_card)?.id ?? '')
  const [transfer, setTransfer] = useState(accounts.find((a) => a.is_default_transfer)?.id ?? '')
  const m = useSafeMutation({
    mutationFn: () => saveDefaultAccounts(store.store_id, card || null, transfer || null),
    onSuccess: () => { toast.success('Cuentas predeterminadas guardadas.'); void qc.invalidateQueries({ queryKey: banksKey(store.store_id) }) },
  })
  return (
    <Card className="mb-6 p-4">
      <h2 className="font-semibold">Cuenta habitual de cada medio</h2>
      <p className="mb-3 text-sm text-gray-500">Se propone sola al cobrar; el cajero puede cambiarla si el cliente pagó a otra cuenta.</p>
      {m.error && <Alert tone="error" className="mb-3">{toUserMessage(m.error)}</Alert>}
      <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <SelectField label="Tarjeta" value={card} onChange={(e) => setCard(e.target.value)}>
          <option value="">Preguntar siempre</option>
          {accounts.filter((a) => a.accepts_card).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </SelectField>
        <SelectField label="Transferencia" value={transfer} onChange={(e) => setTransfer(e.target.value)}>
          <option value="">Preguntar siempre</option>
          {accounts.filter((a) => a.accepts_transfer).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </SelectField>
        <Button variant="secondary" icon={<Save className="size-4" />} loading={m.isPending} onClick={() => m.mutate()}>Guardar</Button>
      </div>
    </Card>
  )
}

const PAGE = 25

function MovementsSection({ accounts }: { accounts: BankAccountSummary[] }) {
  const store = useStore()
  const sym = store.currency_symbol
  const toast = useToast()
  const [accountId, setAccountId] = useState('')
  const [type, setType] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(0)
  const [exporting, setExporting] = useState(false)
  const filters: MovementFilters = { accountId, type, from, to, page, pageSize: PAGE }
  const list = useQuery({ queryKey: [...banksKey(store.store_id), 'movements', filters], queryFn: () => fetchBankMovements(store.store_id, filters, store.timezone), placeholderData: keepPreviousData })
  const name = new Map(accounts.map((a) => [a.id, a.name]))
  const total = list.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE))
  const reset = (fn: (v: string) => void) => (v: string) => { fn(v); setPage(0) }

  const exportCsv = async () => {
    setExporting(true)
    try {
      const all = await fetchBankMovements(store.store_id, { ...filters, page: 0, pageSize: 5000 }, store.timezone)
      await downloadCsv(`bancos_${new Date().toISOString().slice(0, 10)}`, toCsv(all.rows, [
        { header: 'Fecha', value: (r) => formatDateTime(r.created_at, store.timezone) },
        { header: 'Cuenta', value: (r) => name.get(r.account_id) ?? '' },
        { header: 'Tipo', value: (r) => BANK_MOVEMENT_LABEL[r.movement_type] ?? r.movement_type },
        { header: 'Descripción', value: (r) => r.description },
        { header: 'Monto', value: (r) => r.amount.toFixed(2) },
        { header: 'Usuario', value: (r) => r.user_name },
      ]))
      if (all.total > all.rows.length) toast.success(`Se exportaron los ${all.rows.length} movimientos más recientes; acote las fechas para el resto.`)
    } catch (e) {
      toast.error(toUserMessage(e))
    } finally {
      setExporting(false)
    }
  }

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Movimientos</h2>
        <Button size="sm" variant="secondary" icon={<Download className="size-4" />} loading={exporting} disabled={total === 0} onClick={() => void exportCsv()}>Exportar CSV</Button>
      </div>
      <Card className="mb-3 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <SelectField label="Cuenta" value={accountId} onChange={(e) => reset(setAccountId)(e.target.value)}>
          <option value="">Todas</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </SelectField>
        <SelectField label="Tipo" value={type} onChange={(e) => reset(setType)(e.target.value)}>
          <option value="">Todos</option>{Object.entries(BANK_MOVEMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </SelectField>
        <TextField label="Desde" type="date" value={from} onChange={(e) => reset(setFrom)(e.target.value)} />
        <TextField label="Hasta" type="date" value={to} onChange={(e) => reset(setTo)(e.target.value)} />
      </Card>
      <Card>
        {list.isLoading ? <Spinner className="m-6" /> : list.error ? <Alert tone="error" className="m-4">{toUserMessage(list.error)}</Alert> : total === 0 ? (
          <EmptyState icon={Landmark} title="Sin movimientos" description="No hay movimientos bancarios con estos filtros." />
        ) : (
          <>
            <TableWrap>
              <Table>
                <thead><tr><Th>Fecha</Th><Th>Cuenta</Th><Th>Tipo</Th><Th>Descripción</Th><Th className="text-right">Monto</Th><Th>Usuario</Th></tr></thead>
                <tbody>
                  {list.data?.rows.map((r) => (
                    <Tr key={r.id}>
                      <Td className="whitespace-nowrap text-gray-600">{formatDateTime(r.created_at, store.timezone)}</Td>
                      <Td className="whitespace-nowrap">{name.get(r.account_id)}</Td>
                      <Td className="whitespace-nowrap">{BANK_MOVEMENT_LABEL[r.movement_type] ?? r.movement_type}</Td>
                      <Td className="min-w-48">
                        {r.reference_type === 'sale' && r.reference_id ? <Link to={`/ventas/${r.reference_id}`} className="hover:underline">{r.description}</Link> : r.description}
                      </Td>
                      <Td className={cn('whitespace-nowrap text-right font-medium tabular', r.amount < 0 ? 'text-red-600' : 'text-emerald-700')}>{formatMoney(r.amount, sym)}</Td>
                      <Td className="whitespace-nowrap text-gray-600">{r.user_name}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableWrap>
            <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm text-gray-600">
              <span>{total} movimientos</span>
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

function AccountDialog({ storeId, account, currency, onClose }: { storeId: string; account: BankAccountSummary | null; currency: string; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [name, setName] = useState(account?.name ?? '')
  const [bank, setBank] = useState(account?.bank_name ?? '')
  const [number, setNumber] = useState(account?.account_number ?? '')
  const [opening, setOpening] = useState('')
  const [card, setCard] = useState(account?.accepts_card ?? true)
  const [transfer, setTransfer] = useState(account?.accepts_transfer ?? true)
  const [active, setActive] = useState(account?.active ?? true)
  const [error, setError] = useState<string | null>(null)
  const op = opening.trim() ? parseDecimal(opening) : 0
  const m = useSafeMutation({
    mutationFn: () => saveBankAccount(storeId, account?.id ?? null, {
      name, bank_name: bank, account_number: number, opening_balance: op as number, accepts_card: card, accepts_transfer: transfer, active,
    }),
    onSuccess: () => {
      toast.success(account ? 'Cuenta actualizada.' : 'Cuenta registrada.')
      void qc.invalidateQueries({ queryKey: banksKey(storeId) })
      onClose()
    },
  })
  const submit = () => {
    if (name.trim().length < 2 || name.trim().length > 60) return setError('Nombre de la cuenta entre 2 y 60 caracteres.')
    if (bank.trim().length < 2 || bank.trim().length > 60) return setError('Indique el banco.')
    if (number.trim() && !/^[0-9A-Za-z -]{2,34}$/.test(number.trim())) return setError('El número de cuenta solo admite letras, números, espacios y guiones (2 a 34).')
    if (!account && (op === null || Number.isNaN(op) || op < 0 || !isValidAmount(op, 2))) return setError('Saldo inicial inválido.')
    if (!card && !transfer) return setError('La cuenta debe recibir tarjeta, transferencia o ambas.')
    setError(null)
    m.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={m.isPending} title={account ? 'Editar cuenta bancaria' : 'Nueva cuenta bancaria'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={m.isPending} icon={<Save className="size-4" />}>Guardar</Button></>}>
      <div className="space-y-4">
        {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
        <TextField label="Nombre de la cuenta" required value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Ej.: Cuenta corriente córdobas" autoFocus />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Banco" required value={bank} onChange={(e) => setBank(e.target.value)} maxLength={60} />
          <TextField label="Número de cuenta" value={number} onChange={(e) => setNumber(e.target.value)} maxLength={34} hint="Opcional." />
        </div>
        {!account && (
          <TextField label="Saldo actual en el banco" inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} placeholder="0.00"
            hint={`Lo que la cuenta tiene hoy (${currency}). No se puede cambiar después; las diferencias se ajustan con entradas o salidas.`} />
        )}
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">¿Qué cobros entran a esta cuenta?</legend>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-ink" checked={card} onChange={(e) => setCard(e.target.checked)} /> Pagos con tarjeta</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-ink" checked={transfer} onChange={(e) => setTransfer(e.target.checked)} /> Transferencias</label>
        </fieldset>
        {account && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-ink" checked={active} onChange={(e) => setActive(e.target.checked)} /> Cuenta activa
          </label>
        )}
      </div>
    </Dialog>
  )
}

const IN_TYPES: Array<[ManualType, string]> = [['deposit', 'Depósito'], ['interest', 'Intereses']]
const OUT_TYPES: Array<[ManualType, string]> = [['withdrawal', 'Retiro'], ['fee', 'Comisión o cargo bancario']]

function ManualMovementDialog({ storeId, account, dir, currency, onClose }: { storeId: string; account: BankAccountSummary; dir: 'in' | 'out'; currency: string; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const types = dir === 'in' ? IN_TYPES : OUT_TYPES
  const [type, setType] = useState<ManualType>(types[0]![0])
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [opId] = useState(newOpId)
  const a = parseDecimal(amount)
  const m = useSafeMutation({
    mutationFn: () => registerBankMovement(storeId, account.id, type, a as number, description.trim(), opId),
    onSuccess: () => {
      toast.success('Movimiento registrado.')
      void qc.invalidateQueries({ queryKey: banksKey(storeId) })
      onClose()
    },
  })
  const submit = () => {
    if (a === null || Number.isNaN(a) || !(a > 0) || !isValidAmount(a, 2)) return setError('Indique un monto válido.')
    if (description.trim().length < 3) return setError('Describa el movimiento.')
    setError(null)
    m.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={m.isPending} title={dir === 'in' ? 'Entrada a la cuenta' : 'Salida de la cuenta'}
      description={`${account.name} · saldo ${formatMoney(account.balance, currency)}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={m.isPending}>Registrar</Button></>}>
      <div className="space-y-4">
        {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Tipo" value={type} onChange={(e) => setType(e.target.value as ManualType)}>
            {types.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </SelectField>
          <TextField label="Monto" required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" autoFocus />
        </div>
        <TextAreaField label="Descripción" required value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300}
          placeholder={dir === 'in' ? 'Ej.: depósito de socio, intereses de noviembre' : 'Ej.: pago a proveedor por transferencia, comisión POS'} />
        <p className="text-xs text-gray-500">Los cobros de ventas y abonos se registran solos; use esto solo para lo demás.</p>
      </div>
    </Dialog>
  )
}

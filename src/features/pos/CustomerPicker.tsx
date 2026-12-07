import { useDeferredValue, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { Search, UserPen, UserPlus, UserRound, X } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { Spinner } from '@/components/ui/Spinner'
import { TextField } from '@/components/ui/Field'
import { useAuth } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { formatMoney } from '@/lib/format'
import { isValidAmount, parseDecimal } from '@/lib/numbers'
import { createCustomer, searchCustomers, type PosCustomer } from './pos.service'
import { cleanWalkIn, WALK_IN_MAX, WALK_IN_MIN } from './walkIn'

interface Props {
  storeId: string
  currency: string
  value: PosCustomer | null
  onChange: (c: PosCustomer | null) => void
  /** Cliente ocasional: solo un nombre para el ticket (no se registra en Clientes). */
  walkIn?: string
  onWalkInChange?: (name: string) => void
}

export function CustomerPicker({ storeId, currency, value, onChange, walkIn = '', onWalkInChange }: Props) {
  const { can } = useAuth()
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [naming, setNaming] = useState(false)
  const canView = can('customers.view')
  const canWalkIn = !!onWalkInChange

  if (!canView && !canWalkIn) return null

  return (
    <>
      {!value && walkIn ? (
        <div className="flex items-start justify-between gap-2 rounded-lg border border-line bg-white p-3" data-testid="walk-in">
          <div className="min-w-0 text-sm">
            <p className="flex items-center gap-1.5 font-medium"><UserPen className="size-4 text-gray-400" /><span className="truncate">{walkIn}</span></p>
            <p className="mt-0.5 text-xs text-gray-500">Cliente ocasional · solo en el ticket, no se guarda en Clientes</p>
          </div>
          <Button size="sm" variant="ghost" aria-label="Quitar nombre" icon={<X className="size-4" />} onClick={() => onWalkInChange?.('')} />
        </div>
      ) : value ? (
        <div className="flex items-start justify-between gap-2 rounded-lg border border-line bg-white p-3">
          <div className="min-w-0 text-sm">
            <p className="flex items-center gap-1.5 font-medium"><UserRound className="size-4 text-gray-400" />{value.full_name}</p>
            <p className="mt-0.5 text-xs text-gray-500">
              Saldo {formatMoney(value.balance, currency)} · límite {formatMoney(value.credit_limit, currency)}
              {value.credit_blocked && <Badge tone="danger" className="ml-1">Crédito bloqueado</Badge>}
            </p>
          </div>
          <Button size="sm" variant="ghost" aria-label="Quitar cliente" icon={<X className="size-4" />} onClick={() => onChange(null)} />
        </div>
      ) : (
        <Button variant="secondary" className="w-full justify-start" icon={<UserRound className="size-4" />} onClick={() => (canView ? setOpen(true) : setNaming(true))}>
          Cliente: consumidor final <span className="ml-auto text-xs font-normal text-gray-500">{canView ? 'cambiar' : 'poner nombre'}</span>
        </Button>
      )}
      {open && (
        <SearchDialog storeId={storeId} currency={currency} canCreate={can('customers.manage')}
          onPick={(c) => { onChange(c); setOpen(false) }} onCreate={() => { setOpen(false); setCreating(true) }} onClose={() => setOpen(false)}
          onWalkIn={canWalkIn ? (name) => { onChange(null); onWalkInChange?.(name); setOpen(false) } : undefined} />
      )}
      {naming && (
        <WalkInDialog initial={walkIn} onClose={() => setNaming(false)} onSave={(name) => { onChange(null); onWalkInChange?.(name); setNaming(false) }} />
      )}
      {creating && (
        <NewCustomerDialog storeId={storeId} canCredit={can('credit.manage')} onClose={() => setCreating(false)}
          onCreated={(c) => { onChange(c); setCreating(false) }} />
      )}
    </>
  )
}

function SearchDialog({ storeId, currency, canCreate, onPick, onCreate, onClose, onWalkIn }: { storeId: string; currency: string; canCreate: boolean; onPick: (c: PosCustomer) => void; onCreate: () => void; onClose: () => void; onWalkIn?: (name: string) => void }) {
  const [q, setQ] = useState('')
  const dq = useDeferredValue(q)
  const results = useQuery({ queryKey: ['pos-customers', storeId, dq], queryFn: () => searchCustomers(storeId, dq) })
  const walkName = cleanWalkIn(q)
  const footer = (canCreate || onWalkIn) ? (
    <>
      {onWalkIn && (
        <Button variant="secondary" icon={<UserPen className="size-4" />} disabled={!walkName} onClick={() => walkName && onWalkIn(walkName)}
          title={walkName ? undefined : 'Escriba el nombre en «Buscar»'}>
          {walkName ? `Solo nombre: «${walkName.length > 24 ? `${walkName.slice(0, 24)}…` : walkName}»` : 'Solo nombre (ocasional)'}
        </Button>
      )}
      {canCreate && <Button variant="secondary" icon={<UserPlus className="size-4" />} onClick={onCreate}>Nuevo cliente</Button>}
    </>
  ) : undefined
  return (
    <Dialog open onClose={onClose} title="Seleccionar cliente" footer={footer}>
      <div className="space-y-3">
        <div className="relative">
          <TextField label="Buscar" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, teléfono o cédula" className="pl-9" autoFocus />
          <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-gray-400" aria-hidden="true" />
        </div>
        {onWalkIn && (
          <p className="text-xs text-gray-500">¿Cliente de paso? Escriba su nombre y elija «Solo nombre»: sale en el ticket sin registrarlo (no sirve para crédito).</p>
        )}
        {results.isLoading ? <Spinner /> : results.error ? <Alert tone="error">{toUserMessage(results.error)}</Alert> : (results.data?.length ?? 0) === 0 ? (
          <p className="py-4 text-center text-sm text-gray-500">Sin resultados.</p>
        ) : (
          <ul className="max-h-80 divide-y divide-line overflow-y-auto rounded-lg border border-line">
            {results.data?.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => onPick(c)} className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-mist">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{c.full_name}</span>
                    <span className="block text-xs text-gray-500">{[c.phone, c.id_number].filter(Boolean).join(' · ') || '—'}</span>
                  </span>
                  <span className="shrink-0 text-right text-xs">
                    <span className="block tabular">Saldo {formatMoney(c.balance, currency)}</span>
                    {c.credit_blocked ? <Badge tone="danger">Bloqueado</Badge> : <span className="text-gray-500">Disp. {formatMoney(Math.max(c.credit_limit - c.balance, 0), currency)}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  )
}

function NewCustomerDialog({ storeId, canCredit, onClose, onCreated }: { storeId: string; canCredit: boolean; onClose: () => void; onCreated: (c: PosCustomer) => void }) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [idNumber, setIdNumber] = useState('')
  const [limit, setLimit] = useState('')
  const [days, setDays] = useState('')
  const [error, setError] = useState<string | null>(null)
  const save = useSafeMutation({
    mutationFn: () => createCustomer(storeId, {
      full_name: name, phone, id_number: idNumber,
      credit_limit: canCredit ? parseDecimal(limit) ?? 0 : 0,
      credit_days: canCredit && days ? Number(days) : null,
    }),
    onSuccess: onCreated,
  })
  const submit = () => {
    if (name.trim().length < 2) return setError('Escriba el nombre del cliente.')
    if (canCredit && !isValidAmount(parseDecimal(limit) ?? 0, 2)) return setError('Límite de crédito no válido.')
    if (canCredit && days && !(Number.isInteger(Number(days)) && Number(days) >= 1 && Number(days) <= 365)) return setError('Días de crédito entre 1 y 365.')
    setError(null)
    save.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={save.isPending} title="Nuevo cliente"
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={save.isPending} icon={<UserPlus className="size-4" />}>Guardar</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {(error || save.error) && <Alert tone="error" className="sm:col-span-2">{error ?? toUserMessage(save.error)}</Alert>}
        <TextField label="Nombre completo" required value={name} onChange={(e) => setName(e.target.value)} maxLength={160} containerClassName="sm:col-span-2" autoFocus />
        <TextField label="Teléfono" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} inputMode="tel" />
        <TextField label="Cédula / identificación" value={idNumber} onChange={(e) => setIdNumber(e.target.value)} maxLength={40} />
        {canCredit ? (
          <>
            <TextField label="Límite de crédito" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="0.00" hint="0 = sin crédito." />
            <TextField label="Días de crédito" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} placeholder="30" />
          </>
        ) : (
          <p className="text-xs text-gray-500 sm:col-span-2">El límite de crédito lo asigna un usuario con permiso de gestión de crédito.</p>
        )}
      </div>
    </Dialog>
  )
}

function WalkInDialog({ initial, onSave, onClose }: { initial: string; onSave: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState(initial)
  const [error, setError] = useState<string | null>(null)
  const submit = () => {
    const v = cleanWalkIn(name)
    if (!v) return setError(`Escriba un nombre de ${WALK_IN_MIN} a ${WALK_IN_MAX} caracteres.`)
    onSave(v)
  }
  return (
    <Dialog open onClose={onClose} title="Nombre del cliente"
      description="Sale en el ticket. No se registra en Clientes ni sirve para crédito."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} icon={<UserPen className="size-4" />}>Usar nombre</Button></>}>
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); submit() }}>
        {error && <Alert tone="error">{error}</Alert>}
        <TextField label="Nombre" value={name} onChange={(e) => setName(e.target.value)} maxLength={WALK_IN_MAX} autoFocus />
      </form>
    </Dialog>
  )
}

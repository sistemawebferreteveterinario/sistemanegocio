import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Crown, KeyRound, Lock, MonitorSmartphone, Pencil, Plus, Power, Unlock, UserCog, UsersRound } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, initials } from '@/lib/format'
import { cn } from '@/lib/cn'
import { areasOf } from './access'
import { UserEditorDialog } from './UserEditorDialog'
import { DeviceConfigDialog } from './DeviceConfigDialog'
import { fetchDevices, fetchStoreUsers, revokeDevice, setMemberActive, unlockMember, type DeviceRow, type StoreUser } from './users.service'

type Confirm =
  | { kind: 'deactivate' | 'activate' | 'unlock'; user: StoreUser }
  | { kind: 'device'; device: DeviceRow }

export function UsersPage() {
  const store = useStore()
  const { context } = useAuth()
  const toast = useToast()
  const qc = useQueryClient()
  const [editing, setEditing] = useState<{ user: StoreUser | null } | null>(null)
  const [confirm, setConfirm] = useState<Confirm | null>(null)
  const [configuring, setConfiguring] = useState<DeviceRow | null>(null)

  const users = useQuery({ queryKey: ['store-users', store.store_id], queryFn: () => fetchStoreUsers(store.store_id) })
  const devices = useQuery({ queryKey: ['pos-devices', store.store_id], queryFn: () => fetchDevices(store.store_id) })
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['store-users', store.store_id] })
    void qc.invalidateQueries({ queryKey: ['pos-devices', store.store_id] })
  }

  const act = useSafeMutation({
    mutationFn: async (c: Confirm) => {
      if (c.kind === 'device') return revokeDevice(store.store_id, c.device.id)
      if (c.kind === 'unlock') return unlockMember(store.store_id, c.user.member_id)
      return setMemberActive(store.store_id, c.user.member_id, c.kind === 'activate')
    },
    onSuccess: (_d, c) => {
      toast.success(c.kind === 'device' ? 'Equipo retirado.' : c.kind === 'unlock' ? `${c.user.full_name} puede volver a intentar.`
        : c.kind === 'activate' ? `${c.user.full_name} fue reactivado.` : `${c.user.full_name} fue desactivado. Su historial se conserva.`)
      setConfirm(null)
      refresh()
    },
    onError: (e) => toast.error(toUserMessage(e)),
  })

  const list = users.data ?? []
  const active = list.filter((u) => u.active)
  const inactive = list.filter((u) => !u.active)

  const card = (u: StoreUser) => {
    const self = u.user_id === context?.user_id
    const areas = areasOf(u.permissions)
    return (
      <li key={u.member_id} data-testid="user-card" className={cn('flex flex-col rounded-xl border border-line bg-white p-4 shadow-card', !u.active && 'opacity-70')}>
        <div className="flex items-start gap-3">
          <span className={cn('relative grid size-12 shrink-0 place-items-center rounded-full text-base font-bold', u.is_admin ? 'bg-brand text-ink' : 'bg-ink text-white')}>
            {initials(u.full_name)}
            {u.is_admin && <Crown className="absolute -right-1 -top-1 size-5 rounded-full bg-ink p-0.5 text-brand" aria-hidden="true" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{u.full_name}{self && <span className="font-normal text-gray-500"> (usted)</span>}</p>
            <p className="text-sm text-gray-500">{u.is_owner ? 'Administrador principal' : u.is_admin ? 'Administrador' : `${areas.length} ${areas.length === 1 ? 'lugar' : 'lugares'}`}</p>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {!u.active && <Badge tone="neutral">Desactivado</Badge>}
              {u.active && u.locked && <Badge tone="danger"><Lock className="size-3" /> Bloqueado</Badge>}
              {u.active && !u.has_pin && <Badge tone="warning"><KeyRound className="size-3" /> Sin código</Badge>}
              {u.login_kind === 'email' && <Badge tone="dark">También con correo</Badge>}
            </div>
          </div>
        </div>
        {!u.is_admin && areas.length > 0 && (
          <p className="mt-3 line-clamp-2 text-xs text-gray-500" title={areas.join(', ')}>{areas.join(' · ')}</p>
        )}
        <p className="mt-2 text-xs text-gray-400">{u.last_login_at ? `Último ingreso: ${formatDateTime(u.last_login_at, store.timezone)}` : 'Aún no ha entrado con código'}</p>
        <div className="mt-auto flex flex-wrap gap-2 pt-4">
          {u.active ? (
            <>
              <Button size="sm" variant="secondary" icon={<Pencil className="size-3.5" />} onClick={() => setEditing({ user: u })}>Editar</Button>
              {u.locked && <Button size="sm" variant="secondary" icon={<Unlock className="size-3.5" />} onClick={() => setConfirm({ kind: 'unlock', user: u })}>Desbloquear</Button>}
              {!u.is_owner && !self && (
                <Button size="sm" variant="ghost" className="text-red-600 hover:bg-red-50" icon={<Power className="size-3.5" />} onClick={() => setConfirm({ kind: 'deactivate', user: u })}>Desactivar</Button>
              )}
            </>
          ) : (
            <Button size="sm" variant="secondary" icon={<Power className="size-3.5" />} onClick={() => setConfirm({ kind: 'activate', user: u })}>Reactivar</Button>
          )}
        </div>
      </li>
    )
  }

  return (
    <>
      <PageHeader
        title="Usuarios"
        description="Cada persona entra con su propio código de 4 números y solo ve lo que usted le permite."
        actions={<Button icon={<Plus className="size-4" />} onClick={() => setEditing({ user: null })} data-testid="add-user">Agregar usuario</Button>}
      />

      {users.isLoading ? (
        <div className="p-6"><Spinner /></div>
      ) : users.error ? (
        <Alert tone="error">{toUserMessage(users.error)}</Alert>
      ) : list.length === 0 ? (
        <EmptyState icon={UserCog} title="No hay usuarios" />
      ) : (
        <div className="space-y-6">
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{active.map(card)}</ul>
          {inactive.length > 0 && (
            <section>
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-graphite"><UsersRound className="size-4" /> Desactivados ({inactive.length})</h2>
              <p className="mb-3 text-sm text-gray-500">No pueden entrar, pero sus ventas y movimientos se conservan en el historial.</p>
              <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{inactive.map(card)}</ul>
            </section>
          )}
        </div>
      )}

      <Card className="mt-8">
        <CardHeader title="Equipos autorizados" description="Computadoras y teléfonos donde se muestra el panel de usuarios. A cada computadora de caja asígnele su caja y su serie (F1, F2, F3) para vender sin internet. Si pierde un equipo, retírelo aquí." />
        {devices.isLoading ? <div className="p-4"><Spinner /></div>
          : devices.error ? <div className="p-4"><Alert tone="error">{toUserMessage(devices.error)}</Alert></div>
          : (devices.data?.length ?? 0) === 0 ? (
            <p className="px-5 pb-5 text-sm text-gray-500">Aún no hay equipos. Al entrar con su correo y contraseña en un equipo, el sistema le ofrecerá activarlo.</p>
          ) : (
            <ul className="divide-y divide-line">
              {devices.data?.map((d) => (
                <li key={d.id} className="flex items-center gap-3 px-5 py-3">
                  <MonitorSmartphone className="size-5 shrink-0 text-graphite" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{d.name}</p>
                    <p className="text-xs text-gray-500">Activado {formatDateTime(d.created_at, store.timezone)}{d.last_used_at ? ` · usado ${formatDateTime(d.last_used_at, store.timezone)}` : ''}</p>
                    <p className="mt-1 flex flex-wrap gap-1.5">
                      {d.invoice_series ? <Badge tone="brand">Serie {d.invoice_series}</Badge> : <Badge>Sin serie</Badge>}
                      {d.register_id && <Badge>Caja asignada</Badge>}
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => setConfiguring(d)} data-testid="device-configure">Configurar</Button>
                  <Button size="sm" variant="ghost" className="text-red-600 hover:bg-red-50" onClick={() => setConfirm({ kind: 'device', device: d })}>Retirar</Button>
                </li>
              ))}
            </ul>
          )}
      </Card>

      {editing && (
        <UserEditorDialog storeId={store.store_id} user={editing.user} isSelf={editing.user?.user_id === context?.user_id}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh() }} />
      )}

      {configuring && (
        <DeviceConfigDialog storeId={store.store_id} device={configuring} onClose={() => setConfiguring(null)}
          onSaved={() => { setConfiguring(null); refresh() }} />
      )}

      {confirm && (
        <ConfirmDialog open loading={act.isPending} onCancel={() => setConfirm(null)} onConfirm={() => act.mutate(confirm)}
          tone={confirm.kind === 'deactivate' || confirm.kind === 'device' ? 'danger' : 'primary'}
          title={confirm.kind === 'device' ? `¿Retirar «${confirm.device.name}»?` : confirm.kind === 'deactivate' ? `¿Desactivar a ${confirm.user.full_name}?`
            : confirm.kind === 'activate' ? `¿Reactivar a ${confirm.user.full_name}?` : `¿Desbloquear a ${confirm.user.full_name}?`}
          confirmLabel={confirm.kind === 'device' ? 'Retirar equipo' : confirm.kind === 'deactivate' ? 'Desactivar' : confirm.kind === 'activate' ? 'Reactivar' : 'Desbloquear'}
          message={confirm.kind === 'device' ? 'Ese equipo dejará de mostrar el panel de usuarios. Para volver a usarlo, un administrador debe entrar con su correo.'
            : confirm.kind === 'deactivate' ? 'Ya no podrá entrar al sistema. Todo su historial (ventas, cajas, movimientos) se conserva y puede reactivarlo cuando quiera.'
            : confirm.kind === 'activate' ? 'Podrá volver a entrar con su código y los mismos permisos.' : 'Se borran los intentos fallidos y podrá volver a escribir su código.'} />
      )}
    </>
  )
}

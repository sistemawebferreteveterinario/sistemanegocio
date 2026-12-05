import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Pencil, Plus, ShieldCheck, UserCog, Users } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { Table, TableWrap, Td, Th, Tr } from '@/components/ui/Table'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { formatDate, initials } from '@/lib/format'
import { cn } from '@/lib/cn'
import { fetchMembers, fetchPermissionCatalog, fetchRoles, type MemberRow, type RoleRow } from './users.service'
import { CreateUserDialog } from './CreateUserDialog'
import { EditMemberDialog } from './EditMemberDialog'
import { RoleEditorDialog } from './RoleEditorDialog'

export function UsersPage() {
  const store = useStore()
  const { context } = useAuth()
  const [tab, setTab] = useState<'users' | 'roles'>('users')
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<MemberRow | null>(null)
  const [roleDialog, setRoleDialog] = useState<{ open: boolean; role: RoleRow | null }>({ open: false, role: null })

  const members = useQuery({ queryKey: ['members', store.store_id], queryFn: () => fetchMembers(store.store_id) })
  const roles = useQuery({ queryKey: ['roles', store.store_id], queryFn: () => fetchRoles(store.store_id) })
  const catalog = useQuery({ queryKey: ['permission-catalog'], queryFn: fetchPermissionCatalog, staleTime: Infinity })

  return (
    <>
      <PageHeader
        title="Usuarios y roles"
        description="Administre quién accede al sistema y qué puede hacer cada rol."
        actions={
          tab === 'users' ? (
            <Button onClick={() => setCreating(true)} disabled={!roles.data} icon={<Plus className="size-4" />}>Nuevo usuario</Button>
          ) : (
            <Button onClick={() => setRoleDialog({ open: true, role: null })} disabled={!catalog.data} icon={<Plus className="size-4" />}>Nuevo rol</Button>
          )
        }
      />

      <div role="tablist" className="mb-4 inline-flex rounded-lg border border-line bg-white p-1">
        {([['users', 'Usuarios', Users], ['roles', 'Roles y permisos', ShieldCheck]] as const).map(([key, label, Icon]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={cn('inline-flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium', tab === key ? 'bg-ink text-white' : 'text-graphite hover:bg-mist')}
          >
            <Icon className="size-4" /> {label}
          </button>
        ))}
      </div>

      {tab === 'users' ? (
        <Card>
          <CardHeader title="Usuarios del establecimiento" description="Desactivar un usuario conserva su historial de operaciones." />
          {members.isLoading ? (
            <div className="p-6"><Spinner /></div>
          ) : members.error ? (
            <div className="p-4"><Alert tone="error">{toUserMessage(members.error)}</Alert></div>
          ) : (members.data?.length ?? 0) === 0 ? (
            <EmptyState icon={UserCog} title="No hay usuarios" />
          ) : (
            <TableWrap>
              <Table>
                <thead>
                  <tr><Th>Usuario</Th><Th>Rol</Th><Th>Estado</Th><Th className="hidden md:table-cell">Desde</Th><Th className="text-right">Acciones</Th></tr>
                </thead>
                <tbody>
                  {members.data?.map((m) => (
                    <Tr key={m.id}>
                      <Td>
                        <div className="flex items-center gap-3">
                          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-ink text-xs font-bold text-brand">{initials(m.profile?.full_name || m.profile?.email)}</span>
                          <div className="min-w-0">
                            <p className="truncate font-medium">{m.profile?.full_name || '—'} {m.user_id === context?.user_id && <Badge tone="brand">Usted</Badge>}</p>
                            <p className="truncate text-xs text-gray-500">{m.profile?.email}</p>
                          </div>
                        </div>
                      </Td>
                      <Td><Badge tone={m.role?.code === 'admin' ? 'dark' : 'neutral'}>{m.role?.name}</Badge></Td>
                      <Td>{m.active ? <Badge tone="success">Activo</Badge> : <Badge tone="danger">Inactivo</Badge>}</Td>
                      <Td className="hidden text-gray-500 md:table-cell">{formatDate(m.created_at, store.timezone)}</Td>
                      <Td className="text-right">
                        <Button size="sm" variant="secondary" onClick={() => setEditing(m)} disabled={!roles.data} icon={<Pencil className="size-3.5" />}>Editar</Button>
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableWrap>
          )}
        </Card>
      ) : (
        <Card>
          <CardHeader title="Roles" description="Los permisos se aplican en la base de datos; ocultar un menú no es la única barrera." />
          {roles.isLoading || catalog.isLoading ? (
            <div className="p-6"><Spinner /></div>
          ) : roles.error || catalog.error ? (
            <div className="p-4"><Alert tone="error">{toUserMessage(roles.error ?? catalog.error)}</Alert></div>
          ) : (
            <ul className="divide-y divide-line">
              {roles.data?.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                  <div className="min-w-0">
                    <p className="font-medium">{r.name} {r.is_system && <Badge>Sistema</Badge>}</p>
                    <p className="text-sm text-gray-500">{r.description ?? '—'} · {r.role_permissions.length} permisos</p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => setRoleDialog({ open: true, role: r })} icon={<Pencil className="size-3.5" />}>
                    {r.code === 'admin' && r.is_system ? 'Ver' : 'Editar'}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {roles.data && <CreateUserDialog open={creating} onClose={() => setCreating(false)} storeId={store.store_id} roles={roles.data} />}
      {roles.data && editing && (
        <EditMemberDialog key={editing.id} member={editing} onClose={() => setEditing(null)} storeId={store.store_id} roles={roles.data} isSelf={editing.user_id === context?.user_id} />
      )}
      {catalog.data && roleDialog.open && (
        <RoleEditorDialog
          key={roleDialog.role?.id ?? 'new'}
          role={roleDialog.role}
          onClose={() => setRoleDialog({ open: false, role: null })}
          storeId={store.store_id}
          catalog={catalog.data}
        />
      )}
    </>
  )
}

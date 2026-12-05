import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { Save } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { TextField } from '@/components/ui/Field'
import { Alert } from '@/components/ui/Alert'
import { useToast } from '@/components/ui/toastContext'
import { AppError, toUserMessage } from '@/lib/errors'
import { saveRole, type PermissionRow, type RoleRow } from './users.service'

/** El padre lo monta con key distinta por rol para reiniciar el estado. */
interface Props {
  role: RoleRow | null
  onClose: () => void
  storeId: string
  catalog: PermissionRow[]
}

export function RoleEditorDialog({ role, onClose, storeId, catalog }: Props) {
  const toast = useToast()
  const qc = useQueryClient()
  const locked = !!role && role.code === 'admin' && role.is_system
  const [name, setName] = useState(role?.name ?? '')
  const [code, setCode] = useState(role?.code ?? '')
  const [description, setDescription] = useState(role?.description ?? '')
  const [selected, setSelected] = useState<Set<string>>(() => new Set(role?.role_permissions.map((p) => p.permission_code) ?? []))

  const grouped = useMemo(() => {
    const m = new Map<string, PermissionRow[]>()
    for (const p of catalog) m.set(p.module, [...(m.get(p.module) ?? []), p])
    return [...m.entries()]
  }, [catalog])

  const mutation = useSafeMutation({
    mutationFn: () => {
      if (name.trim().length < 2) throw new AppError('Ingrese el nombre del rol.')
      if (!role && !/^[a-z][a-z0-9_]{1,39}$/.test(code)) throw new AppError('El código debe iniciar con letra y usar solo minúsculas, números o guion bajo.')
      return saveRole({ storeId, roleId: role?.id ?? null, code, name: name.trim(), description, permissions: [...selected] })
    },
    onSuccess: () => {
      toast.success('Rol guardado.')
      void qc.invalidateQueries({ queryKey: ['roles', storeId] })
      void qc.invalidateQueries({ queryKey: ['my-context'] })
      onClose()
    },
  })

  const toggle = (code: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(code)) next.delete(code)
      else next.add(code)
      return next
    })

  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      busy={mutation.isPending}
      title={role ? `Rol: ${role.name}` : 'Nuevo rol'}
      description={locked ? 'El rol Administrador tiene siempre todos los permisos y no se puede modificar.' : 'Seleccione qué puede hacer este rol. Los permisos se validan en la base de datos.'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{locked ? 'Cerrar' : 'Cancelar'}</Button>
          {!locked && <Button onClick={() => mutation.mutate()} loading={mutation.isPending} icon={<Save className="size-4" />}>Guardar rol</Button>}
        </>
      }
    >
      <div className="space-y-5">
        {mutation.error && <Alert tone="error">{toUserMessage(mutation.error)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField label="Nombre" value={name} onChange={(e) => setName(e.target.value)} disabled={locked} required />
          <TextField label="Código" value={code} onChange={(e) => setCode(e.target.value.toLowerCase())} disabled={!!role} hint={role ? undefined : 'Ej.: cajero'} required />
          <TextField label="Descripción" value={description} onChange={(e) => setDescription(e.target.value)} disabled={locked} />
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {grouped.map(([module, perms]) => (
            <fieldset key={module} className="rounded-lg border border-line p-3">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-gray-500">{module}</legend>
              <div className="space-y-2">
                {perms.map((p) => (
                  <label key={p.code} className="flex items-start gap-2.5 text-sm">
                    <input type="checkbox" className="mt-0.5 size-4 accent-ink" checked={locked || selected.has(p.code)} disabled={locked} onChange={() => toggle(p.code)} />
                    <span>
                      {p.description}
                      <span className="block font-mono text-[11px] text-gray-400">{p.code}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
      </div>
    </Dialog>
  )
}

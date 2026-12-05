import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { KeyRound, Save } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Button } from '@/components/ui/Button'
import { SelectField, TextField } from '@/components/ui/Field'
import { Alert } from '@/components/ui/Alert'
import { useToast } from '@/components/ui/toastContext'
import { toUserMessage } from '@/lib/errors'
import { passwordSchema } from '@/features/auth/passwordPolicy'
import { resetMemberPassword, updateMember, type MemberRow, type RoleRow } from './users.service'

/** El componente padre lo monta con key={member.id} para reiniciar el estado. */
interface Props { member: MemberRow; onClose: () => void; storeId: string; roles: RoleRow[]; isSelf: boolean }

export function EditMemberDialog({ member, onClose, storeId, roles, isSelf }: Props) {
  const toast = useToast()
  const qc = useQueryClient()
  const [roleId, setRoleId] = useState(member.role_id)
  const [active, setActive] = useState(member.active)
  const [confirmDeactivate, setConfirmDeactivate] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [pwdError, setPwdError] = useState<string | null>(null)

  const save = useSafeMutation({
    mutationFn: () => updateMember(member.id, roleId, active),
    onSuccess: () => {
      toast.success('Usuario actualizado.')
      void qc.invalidateQueries({ queryKey: ['members', storeId] })
      setConfirmDeactivate(false)
      onClose()
    },
    onError: () => setConfirmDeactivate(false),
  })

  const reset = useSafeMutation({
    mutationFn: () => resetMemberPassword(storeId, member.user_id, newPassword),
    onSuccess: () => {
      toast.success('Contraseña temporal asignada.')
      setNewPassword('')
    },
  })

  const submit = () => {
    if (member.active && !active) setConfirmDeactivate(true)
    else save.mutate()
  }

  const onReset = () => {
    const r = passwordSchema.safeParse(newPassword)
    if (!r.success) {
      setPwdError(r.error.issues[0]?.message ?? 'Contraseña no válida')
      return
    }
    setPwdError(null)
    reset.mutate()
  }

  return (
    <>
      <Dialog
        open={!confirmDeactivate}
        onClose={onClose}
        busy={save.isPending || reset.isPending}
        title={member.profile?.full_name || member.profile?.email || 'Usuario'}
        description={member.profile?.email ?? undefined}
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
            <Button onClick={submit} loading={save.isPending} disabled={isSelf} icon={<Save className="size-4" />}>Guardar cambios</Button>
          </>
        }
      >
        <div className="space-y-5">
          {isSelf && <Alert tone="info">No puede cambiar su propio rol ni desactivarse. Pida a otro administrador que lo haga.</Alert>}
          {save.error && <Alert tone="error">{toUserMessage(save.error)}</Alert>}
          <SelectField label="Rol" value={roleId} onChange={(e) => setRoleId(e.target.value)} disabled={isSelf}>
            {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </SelectField>
          <label className="flex items-start gap-3 rounded-lg border border-line p-3">
            <input type="checkbox" className="mt-0.5 size-4 accent-ink" checked={active} onChange={(e) => setActive(e.target.checked)} disabled={isSelf} />
            <span className="text-sm">
              <span className="font-medium">Acceso activo</span>
              <span className="block text-gray-500">Si lo desactiva, pierde acceso inmediato a la información de este establecimiento. Su historial se conserva.</span>
            </span>
          </label>
          {!isSelf && (
            <div className="rounded-lg border border-line p-3">
              <p className="mb-2 text-sm font-medium">Asignar contraseña temporal</p>
              {reset.error && <Alert tone="error" className="mb-2">{toUserMessage(reset.error)}</Alert>}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
                <TextField label="Nueva contraseña" type="text" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} error={pwdError ?? undefined} containerClassName="flex-1" />
                <Button variant="dark" className="sm:mt-[26px]" onClick={onReset} loading={reset.isPending} icon={<KeyRound className="size-4" />}>Asignar</Button>
              </div>
            </div>
          )}
        </div>
      </Dialog>
      <ConfirmDialog
        open={confirmDeactivate}
        title="Desactivar usuario"
        tone="danger"
        confirmLabel="Desactivar"
        loading={save.isPending}
        message={<>¿Confirma que desea desactivar a <strong>{member.profile?.full_name || member.profile?.email}</strong>? No podrá ingresar a este establecimiento.</>}
        onConfirm={() => save.mutate()}
        onCancel={() => setConfirmDeactivate(false)}
      />
    </>
  )
}

import { useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { UserPlus } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { SelectField, TextField } from '@/components/ui/Field'
import { Alert } from '@/components/ui/Alert'
import { useToast } from '@/components/ui/toastContext'
import { toUserMessage } from '@/lib/errors'
import { emailSchema, passwordSchema } from '@/features/auth/passwordPolicy'
import { createUser, type RoleRow } from './users.service'

const schema = z.object({
  full_name: z.string().trim().min(3, 'Ingrese el nombre completo').max(120),
  email: emailSchema,
  role_id: z.string().uuid('Seleccione un rol'),
  password: passwordSchema,
})
type Values = z.infer<typeof schema>

export function CreateUserDialog({ open, onClose, storeId, roles }: { open: boolean; onClose: () => void; storeId: string; roles: RoleRow[] }) {
  const toast = useToast()
  const qc = useQueryClient()
  const sellerRole = roles.find((r) => r.code === 'seller')
  const form = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { full_name: '', email: '', role_id: sellerRole?.id ?? '', password: '' } })

  const mutation = useSafeMutation({
    mutationFn: (v: Values) => createUser({ store_id: storeId, ...v }),
    onSuccess: (res) => {
      toast.success(res.existing ? 'El usuario ya existía y fue vinculado a este establecimiento.' : 'Usuario creado. Entréguele su contraseña temporal de forma segura.')
      void qc.invalidateQueries({ queryKey: ['members', storeId] })
      form.reset()
      onClose()
    },
  })

  return (
    <Dialog
      open={open}
      onClose={onClose}
      busy={mutation.isPending}
      title="Nuevo usuario"
      description="El usuario podrá ingresar con este correo y la contraseña temporal; luego podrá cambiarla en su perfil."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>Cancelar</Button>
          <Button type="submit" form="create-user-form" loading={mutation.isPending} icon={<UserPlus className="size-4" />}>Crear usuario</Button>
        </>
      }
    >
      <form id="create-user-form" noValidate onSubmit={form.handleSubmit((v) => mutation.mutate(v))} className="grid gap-4 sm:grid-cols-2">
        {mutation.error && <Alert tone="error" className="sm:col-span-2">{toUserMessage(mutation.error)}</Alert>}
        <TextField label="Nombre completo" required autoFocus containerClassName="sm:col-span-2" error={form.formState.errors.full_name?.message} {...form.register('full_name')} />
        <TextField label="Correo electrónico" type="email" autoComplete="off" required error={form.formState.errors.email?.message} {...form.register('email')} />
        <SelectField label="Rol" required error={form.formState.errors.role_id?.message} {...form.register('role_id')}>
          <option value="">Seleccione…</option>
          {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </SelectField>
        <TextField
          label="Contraseña temporal"
          type="text"
          autoComplete="new-password"
          required
          containerClassName="sm:col-span-2"
          hint="Mínimo 10 caracteres con mayúscula, minúscula y número. Si el correo ya existe en el sistema, no se cambia su contraseña."
          error={form.formState.errors.password?.message}
          {...form.register('password')}
        />
      </form>
    </Dialog>
  )
}

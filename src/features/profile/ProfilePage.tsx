import { useSafeMutation } from '@/lib/useSafeMutation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { KeyRound, Save } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { TextField } from '@/components/ui/Field'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { changePassword } from '@/features/auth/auth.service'
import { passwordSchema } from '@/features/auth/passwordPolicy'
import { saveMemberProfile } from '@/features/users/users.service'
import { MyPinCard } from './MyPinCard'
import { AppError, toUserMessage } from '@/lib/errors'

const profileSchema = z.object({
  full_name: z.string().trim().min(3, 'Ingrese su nombre completo').max(120),
  phone: z.string().trim().max(40).regex(/^[0-9+\-\s()]*$/, 'Solo números y símbolos telefónicos'),
})
const passwordFormSchema = z
  .object({ current: z.string().min(1, 'Ingrese su contraseña actual'), password: passwordSchema, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Las contraseñas no coinciden' })
  .refine((v) => v.password !== v.current, { path: ['password'], message: 'Debe ser diferente a la actual' })

export function ProfilePage() {
  const { context, refreshContext, can } = useAuth()
  // Solo el administrador cambia nombres, teléfonos y códigos (también los suyos).
  const canEdit = can('users.manage')
  const store = useStore()
  const toast = useToast()
  const profile = context?.profile

  const pForm = useForm<z.infer<typeof profileSchema>>({
    resolver: zodResolver(profileSchema),
    values: { full_name: profile?.full_name ?? '', phone: profile?.phone ?? '' },
  })
  const saveProfile = useSafeMutation({
    mutationFn: async (v: z.infer<typeof profileSchema>) => {
      if (!profile) throw new AppError('Perfil no disponible')
      await saveMemberProfile(store.store_id, store.member_id, v.full_name, v.phone)
    },
    onSuccess: async () => {
      toast.success('Perfil actualizado.')
      await refreshContext()
    },
  })

  const pwdForm = useForm<z.infer<typeof passwordFormSchema>>({ resolver: zodResolver(passwordFormSchema) })
  const savePwd = useSafeMutation({
    mutationFn: (v: z.infer<typeof passwordFormSchema>) => changePassword(profile?.email ?? '', v.current, v.password),
    onSuccess: () => {
      toast.success('Contraseña actualizada.')
      pwdForm.reset({ current: '', password: '', confirm: '' })
    },
  })

  return (
    <>
      <PageHeader title="Mi perfil" description="Sus datos aparecen en tickets y en la bitácora de operaciones." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Datos personales" actions={<Badge tone="dark">{store.role_name}</Badge>} />
          <CardBody>
            <form noValidate onSubmit={pForm.handleSubmit((v) => saveProfile.mutate(v))} className="space-y-4">
              {saveProfile.error && <Alert tone="error">{toUserMessage(saveProfile.error)}</Alert>}
              {store.login_kind === 'email' && (
                <TextField label="Correo electrónico" value={profile?.email ?? ''} disabled hint="El correo solo puede cambiarlo el administrador del sistema." />
              )}
              <TextField label="Nombre completo" required disabled={!canEdit} error={pForm.formState.errors.full_name?.message} {...pForm.register('full_name')} />
              <TextField label="Teléfono" type="tel" disabled={!canEdit} error={pForm.formState.errors.phone?.message} {...pForm.register('phone')} />
              {canEdit
                ? <Button type="submit" loading={saveProfile.isPending} icon={<Save className="size-4" />}>Guardar</Button>
                : <Alert tone="info">Su nombre, teléfono y código de acceso solo los puede cambiar el administrador. Si necesita un cambio, pídaselo.</Alert>}
            </form>
          </CardBody>
        </Card>
        {canEdit && <MyPinCard />}
        {store.login_kind === 'email' && (
        <Card>
          <CardHeader title="Cambiar contraseña" description="Mínimo 10 caracteres, con mayúscula, minúscula y número." />
          <CardBody>
            <form noValidate onSubmit={pwdForm.handleSubmit((v) => savePwd.mutate(v))} className="space-y-4">
              {savePwd.error && <Alert tone="error">{toUserMessage(savePwd.error)}</Alert>}
              <TextField label="Contraseña actual" type="password" autoComplete="current-password" required error={pwdForm.formState.errors.current?.message} {...pwdForm.register('current')} />
              <TextField label="Nueva contraseña" type="password" autoComplete="new-password" required error={pwdForm.formState.errors.password?.message} {...pwdForm.register('password')} />
              <TextField label="Confirmar nueva contraseña" type="password" autoComplete="new-password" required error={pwdForm.formState.errors.confirm?.message} {...pwdForm.register('confirm')} />
              <Button type="submit" variant="dark" loading={savePwd.isPending} icon={<KeyRound className="size-4" />}>Actualizar contraseña</Button>
            </form>
          </CardBody>
        </Card>
        )}
      </div>
    </>
  )
}

import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { TextField } from '@/components/ui/Field'
import { Alert } from '@/components/ui/Alert'
import { PageLoader } from '@/components/ui/Spinner'
import { toUserMessage } from '@/lib/errors'
import { AuthLayout } from './AuthLayout'
import { updatePassword, verifyRecoveryToken } from './auth.service'
import { passwordSchema } from './passwordPolicy'
import { useAuth } from './useAuth'

const schema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'Las contraseñas no coinciden' })

export function ResetPasswordPage() {
  const { session, initializing, signOut } = useAuth()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const tokenHash = params.get('token_hash')
  const [verifying, setVerifying] = useState(!!tokenHash)
  const [linkError, setLinkError] = useState<string | null>(params.get('error_description'))
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const { register, handleSubmit, formState } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) })

  useEffect(() => {
    if (!tokenHash) return
    let cancelled = false
    verifyRecoveryToken(tokenHash)
      .catch((e: unknown) => !cancelled && setLinkError(toUserMessage(e)))
      .finally(() => !cancelled && setVerifying(false))
    return () => {
      cancelled = true
    }
  }, [tokenHash])

  const onSubmit = handleSubmit(async ({ password }) => {
    setSubmitError(null)
    try {
      await updatePassword(password)
      setDone(true)
      await signOut('Contraseña actualizada. Ingrese con su nueva contraseña.')
      navigate('/ingresar', { replace: true })
    } catch (e) {
      setSubmitError(toUserMessage(e))
    }
  })

  if (initializing || verifying) return <PageLoader label="Validando enlace…" />

  if (linkError || !session) {
    return (
      <AuthLayout title="Enlace no válido">
        <Alert tone="error">{linkError ?? 'El enlace de recuperación expiró o ya fue utilizado. Solicite uno nuevo.'}</Alert>
        <Link to="/recuperar-contrasena" className="mt-4 block text-center text-sm font-medium text-graphite hover:underline">Solicitar nuevo enlace</Link>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout title="Crear nueva contraseña" subtitle="Mínimo 10 caracteres, con mayúscula, minúscula y número.">
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {submitError && <Alert tone="error">{submitError}</Alert>}
        {done && <Alert tone="success">Contraseña actualizada.</Alert>}
        <TextField label="Nueva contraseña" type="password" autoComplete="new-password" autoFocus required error={formState.errors.password?.message} {...register('password')} />
        <TextField label="Confirmar contraseña" type="password" autoComplete="new-password" required error={formState.errors.confirm?.message} {...register('confirm')} />
        <Button type="submit" size="lg" className="w-full" loading={formState.isSubmitting} icon={<KeyRound className="size-4" />}>
          Guardar contraseña
        </Button>
      </form>
    </AuthLayout>
  )
}

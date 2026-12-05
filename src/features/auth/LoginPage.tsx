import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Eye, EyeOff, LogIn } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { TextField } from '@/components/ui/Field'
import { Alert } from '@/components/ui/Alert'
import { toUserMessage } from '@/lib/errors'
import { AuthLayout } from './AuthLayout'
import { signIn } from './auth.service'
import { emailSchema } from './passwordPolicy'
import { useAuth } from './useAuth'

const schema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Ingrese su contraseña'),
})
type FormValues = z.infer<typeof schema>

export function LoginPage() {
  const { session, initializing, signOutReason } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [error, setError] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const { register, handleSubmit, formState } = useForm<FormValues>({ resolver: zodResolver(schema) })

  const from = (location.state as { from?: string } | null)?.from ?? '/'
  if (!initializing && session) return <Navigate to={from} replace />

  const onSubmit = handleSubmit(async (values) => {
    setError(null)
    try {
      await signIn(values.email, values.password)
      navigate(from, { replace: true })
    } catch (e) {
      setError(toUserMessage(e))
    }
  })

  return (
    <AuthLayout title="Ingresar al sistema" subtitle="Use el correo y la contraseña que le asignó el administrador.">
      <form onSubmit={onSubmit} noValidate className="space-y-4">
        {signOutReason && !error && <Alert tone="info">{signOutReason}</Alert>}
        {error && <Alert tone="error">{error}</Alert>}
        <TextField
          label="Correo electrónico"
          type="email"
          autoComplete="username"
          inputMode="email"
          autoFocus
          required
          error={formState.errors.email?.message}
          {...register('email')}
        />
        <div className="relative">
          <TextField
            label="Contraseña"
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            required
            className="pr-10"
            error={formState.errors.password?.message}
            {...register('password')}
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            className="absolute right-2 top-[30px] rounded p-1.5 text-gray-500 hover:text-ink"
            aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
          >
            {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
        <Button type="submit" size="lg" className="w-full" loading={formState.isSubmitting} icon={<LogIn className="size-4" />}>
          Ingresar
        </Button>
        <p className="text-center text-sm">
          <Link to="/recuperar-contrasena" className="font-medium text-graphite underline-offset-4 hover:underline">
            ¿Olvidó su contraseña?
          </Link>
        </p>
      </form>
    </AuthLayout>
  )
}

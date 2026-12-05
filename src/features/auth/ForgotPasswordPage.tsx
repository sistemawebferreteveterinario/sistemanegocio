import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Mail } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { TextField } from '@/components/ui/Field'
import { Alert } from '@/components/ui/Alert'
import { toUserMessage } from '@/lib/errors'
import { AuthLayout } from './AuthLayout'
import { requestPasswordReset } from './auth.service'
import { emailSchema } from './passwordPolicy'

const schema = z.object({ email: emailSchema })

export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { register, handleSubmit, formState } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) })

  const onSubmit = handleSubmit(async ({ email }) => {
    setError(null)
    try {
      await requestPasswordReset(email)
      setSent(true)
    } catch (e) {
      setError(toUserMessage(e))
    }
  })

  return (
    <AuthLayout title="Recuperar contraseña" subtitle="Le enviaremos un enlace para crear una nueva contraseña.">
      {sent ? (
        <div className="space-y-4">
          {/* Mensaje neutro: no revela si el correo existe. */}
          <Alert tone="success" title="Revise su correo">
            Si el correo está registrado, recibirá un enlace en unos minutos. Revise también la carpeta de spam.
          </Alert>
          <Link to="/ingresar" className="block text-center text-sm font-medium text-graphite hover:underline">Volver a ingresar</Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {error && <Alert tone="error">{error}</Alert>}
          <TextField label="Correo electrónico" type="email" autoComplete="email" autoFocus required error={formState.errors.email?.message} {...register('email')} />
          <Button type="submit" size="lg" className="w-full" loading={formState.isSubmitting} icon={<Mail className="size-4" />}>
            Enviar enlace
          </Button>
          <Link to="/ingresar" className="block text-center text-sm font-medium text-graphite hover:underline">Volver a ingresar</Link>
        </form>
      )}
    </AuthLayout>
  )
}

import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { Card, CardBody, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { TextField } from '@/components/ui/Field'
import { Alert } from '@/components/ui/Alert'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { setMemberPin } from '@/features/auth/pin.service'
import { pinProblem } from '@/features/users/access'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { AppError, toUserMessage } from '@/lib/errors'

/** Crear o cambiar el propio código de 4 números. */
export function MyPinCard() {
  const store = useStore()
  const { refreshContext } = useAuth()
  const toast = useToast()
  const [pin, setPin] = useState('')
  const [pin2, setPin2] = useState('')
  const clean = (v: string) => v.replace(/\D/g, '').slice(0, 4)

  const save = useSafeMutation({
    mutationFn: async () => {
      const p = pinProblem(pin)
      if (p) throw new AppError(p)
      if (pin !== pin2) throw new AppError('Los códigos no coinciden.')
      await setMemberPin(store.store_id, store.member_id, pin)
    },
    onSuccess: async () => {
      toast.success('Código actualizado. Úselo la próxima vez que entre.')
      setPin('')
      setPin2('')
      await refreshContext()
    },
  })

  return (
    <Card>
      <CardHeader title={store.has_pin ? 'Cambiar mi código' : 'Crear mi código'} description="Código de 4 números para entrar desde el panel de usuarios. No lo comparta." />
      <CardBody>
        <form noValidate onSubmit={(e) => { e.preventDefault(); save.mutate() }} className="space-y-4">
          {save.error && <Alert tone="error">{toUserMessage(save.error)}</Alert>}
          <div className="grid grid-cols-2 gap-3">
            <TextField label="Nuevo código" type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={pin}
              className="text-center font-mono text-lg tracking-[0.6em]" onChange={(e) => setPin(clean(e.target.value))} />
            <TextField label="Repetir código" type="password" inputMode="numeric" autoComplete="off" maxLength={4} value={pin2}
              className="text-center font-mono text-lg tracking-[0.6em]" onChange={(e) => setPin2(clean(e.target.value))} />
          </div>
          <Button type="submit" variant="dark" loading={save.isPending} icon={<KeyRound className="size-4" />}>Guardar código</Button>
        </form>
      </CardBody>
    </Card>
  )
}

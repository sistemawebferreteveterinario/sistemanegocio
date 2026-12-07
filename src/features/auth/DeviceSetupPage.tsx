import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { Check, KeyRound, MonitorSmartphone, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { TextField } from '@/components/ui/Field'
import { Alert } from '@/components/ui/Alert'
import { cn } from '@/lib/cn'
import { toUserMessage } from '@/lib/errors'
import { AuthLayout } from './AuthLayout'
import { PinPad } from './PinPad'
import { useAuth, useStore } from './useAuth'
import { getDevice, saveDevice, skipSetup } from './device'
import { deviceLabel, registerDevice, setMemberPin } from './pin.service'

/**
 * Después de entrar con correo y contraseña, el administrador:
 *  1. crea su código de 4 números (solo la primera vez)
 *  2. activa el panel de perfiles en este equipo
 */
export function DeviceSetupPage() {
  const store = useStore()
  const { refreshContext, signOut } = useAuth()
  const navigate = useNavigate()
  const [needsPin] = useState(!store.has_pin)
  const [step, setStep] = useState<'pin' | 'confirm' | 'device'>(needsPin ? 'pin' : 'device')
  const [first, setFirst] = useState('')
  const [pin, setPin] = useState('')
  const [errorKey, setErrorKey] = useState(0)
  const [message, setMessage] = useState<string | null>(null)
  const [name, setName] = useState(deviceLabel)
  const [busy, setBusy] = useState(false)

  if (getDevice()?.storeId === store.store_id) return <Navigate to="/" replace />

  const fail = (text: string) => { setMessage(text); setErrorKey((k) => k + 1); setPin('') }

  const onPin = async (v: string) => {
    if (step === 'pin') { setFirst(v); setPin(''); setMessage(null); setStep('confirm'); return }
    if (v !== first) { fail('Los códigos no coinciden. Escríbalo de nuevo.'); setStep('pin'); setFirst(''); return }
    setBusy(true)
    try {
      await setMemberPin(store.store_id, store.member_id, v)
      await refreshContext()
      setMessage(null)
      setStep('device')
    } catch (e) {
      fail(toUserMessage(e))
      setStep('pin')
      setFirst('')
    } finally {
      setBusy(false)
    }
  }

  const activate = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const r = await registerDevice(store.store_id, name.trim() || deviceLabel())
      saveDevice({ token: r.device_token, storeId: store.store_id, storeName: r.store_name })
      await signOut('Equipo activado. Toque su nombre para entrar con su código.')
      navigate('/perfiles', { replace: true })
    } catch (e) {
      setMessage(toUserMessage(e))
      setBusy(false)
    }
  }

  const later = () => { skipSetup(); navigate('/', { replace: true }) }

  const steps = needsPin ? ['Su código', 'Este equipo'] : ['Este equipo']
  const current = step === 'device' ? steps.length - 1 : 0

  return (
    <AuthLayout
      title={step === 'device' ? 'Activar el panel de usuarios' : step === 'confirm' ? 'Confirme su código' : 'Cree su código de administrador'}
      subtitle={step === 'device'
        ? 'Desde ahora, en este equipo cada persona entrará tocando su nombre y escribiendo su código de 4 números.'
        : step === 'confirm' ? 'Escriba el mismo código otra vez.' : 'Con este código de 4 números entrará como administrador desde el panel de usuarios.'}>
      <ol className="mb-6 flex items-center gap-2 text-xs font-medium" aria-label="Pasos">
        {steps.map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            {i > 0 && <span className="h-px w-6 bg-line" aria-hidden="true" />}
            <span className={cn('grid size-6 place-items-center rounded-full', i < current ? 'bg-emerald-600 text-white' : i === current ? 'bg-ink text-brand' : 'bg-white text-gray-400 ring-1 ring-line')}>
              {i < current ? <Check className="size-3.5" /> : i + 1}
            </span>
            <span className={i === current ? 'text-ink' : 'text-gray-500'}>{s}</span>
          </li>
        ))}
      </ol>

      {step !== 'device' ? (
        <div className="rounded-2xl bg-white p-6 shadow-card" data-testid="setup-pin">
          <div className="mb-4 flex items-center gap-2 text-sm font-medium text-graphite"><KeyRound className="size-4" /> {step === 'pin' ? 'Nuevo código' : 'Repita el código'}</div>
          {message && <p role="alert" className="mb-4 text-center text-sm text-red-600">{message}</p>}
          <PinPad tone="light" value={pin} onChange={setPin} onComplete={(v) => void onPin(v)} disabled={busy} errorKey={errorKey} />
          <p className="mt-4 text-center text-xs text-gray-500">No use 1234, 0000 ni números seguidos.</p>
        </div>
      ) : (
        <div className="space-y-4" data-testid="setup-device">
          {needsPin && <Alert tone="success" title="Código creado">Guárdelo en un lugar seguro; no se lo pida a nadie más.</Alert>}
          {message && <Alert tone="error">{message}</Alert>}
          <div className="flex gap-3 rounded-2xl bg-white p-4 shadow-card">
            <MonitorSmartphone className="size-6 shrink-0 text-graphite" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <TextField label="Nombre de este equipo" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} hint="Ejemplo: Caja principal. Lo verá en «Usuarios → Equipos autorizados»." />
            </div>
          </div>
          <Button size="lg" className="w-full" loading={busy} icon={<ShieldCheck className="size-5" />} onClick={() => void activate()}>
            Activar y mostrar el panel
          </Button>
        </div>
      )}
      <button type="button" onClick={later} disabled={busy} className="mt-5 w-full text-center text-sm text-gray-500 underline-offset-4 hover:text-ink hover:underline">
        Ahora no, seguir con mi correo
      </button>
    </AuthLayout>
  )
}

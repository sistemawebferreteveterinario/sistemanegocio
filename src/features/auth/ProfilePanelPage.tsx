import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Crown, KeyRound, Lock, LogIn, RefreshCw, ShieldCheck, WifiOff } from 'lucide-react'
import { BrandMark } from '@/components/layout/BrandMark'
import { Spinner } from '@/components/ui/Spinner'
import { cn } from '@/lib/cn'
import { initials } from '@/lib/format'
import { useAuth } from './useAuth'
import { clearDevice, getDevice, onDeviceChange } from './device'
import { PinPad } from './PinPad'
import { PinError, fetchDeviceProfiles, pinLogin, type PanelProfile } from './pin.service'
import { OfflinePinError, forgetAllPins, forgetPin, offlinePinLogin, offlineProfiles, pruneOfflinePins, rememberPin } from '@/desktop/offlineAuth'
import { isDesktop } from '@/desktop/platform'
import { getConnectionState, onConnectionChange } from '@/desktop/connection'

const useDevice = () => useSyncExternalStore(onDeviceChange, () => window.localStorage.getItem('pos.device'))

function Clock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 15_000)
    return () => window.clearInterval(t)
  }, [])
  return (
    <div className="text-right leading-tight">
      <p className="text-2xl font-semibold tabular text-white sm:text-3xl">{now.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}</p>
      <p className="text-xs capitalize text-white/50 sm:text-sm">{now.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
    </div>
  )
}

function Avatar({ p, size = 'md' }: { p: PanelProfile; size?: 'md' | 'lg' }) {
  return (
    <span className={cn('relative grid shrink-0 place-items-center rounded-full font-bold',
      p.is_admin ? 'bg-brand text-ink' : 'bg-white/10 text-white ring-1 ring-white/20',
      size === 'lg' ? 'size-24 text-3xl' : 'size-16 text-xl sm:size-20 sm:text-2xl')}>
      {initials(p.full_name)}
      {p.is_admin && (
        <span className="absolute -bottom-1 -right-1 grid size-7 place-items-center rounded-full bg-ink ring-2 ring-brand">
          <Crown className="size-3.5 text-brand" aria-hidden="true" />
        </span>
      )}
    </span>
  )
}

/** «en 4 min», para bloqueos temporales. */
function minutesLeft(iso: string | null | undefined): number | null {
  if (!iso) return null
  const ms = new Date(iso).getTime() - Date.now()
  return Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 60_000) : null
}

/**
 * Panel de perfiles: lo primero que se ve en un equipo autorizado.
 * Cada persona toca su nombre y escribe su código de 4 números.
 */
export function ProfilePanelPage() {
  const { userId, initializing, signOutReason } = useAuth()
  useDevice()
  const device = getDevice()
  const navigate = useNavigate()
  const [selected, setSelected] = useState<PanelProfile | null>(null)
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ text: string; key: number } | null>(null)

  const q = useQuery({
    queryKey: ['panel-profiles', device?.token],
    queryFn: () => fetchDeviceProfiles(device!.token),
    enabled: !!device && !userId,
    retry: (n, e) => !(e instanceof PinError && e.code === 'DEVICE') && getConnectionState() !== 'offline' && n < 2,
    staleTime: 0,
    refetchOnWindowFocus: true,
  })
  const deviceRevoked = q.error instanceof PinError && q.error.code === 'DEVICE'
  const noInternet = q.error instanceof PinError && q.error.code === 'NETWORK'
  const storeId = device?.storeId

  // La lista de la nube manda: quien ya no está, no tiene código o está bloqueado no entra sin internet.
  useEffect(() => {
    if (storeId && q.data) pruneOfflinePins(storeId, q.data.profiles)
  }, [storeId, q.data])
  useEffect(() => {
    if (storeId && deviceRevoked) forgetAllPins(storeId)
  }, [storeId, deviceRevoked])
  // Volvió el internet: se pide de nuevo la lista a la nube.
  const refetch = q.refetch
  useEffect(() => onConnectionChange((c) => { if (c === 'online') void refetch() }), [refetch])

  // Sin internet: quienes ya entraron con internet en esta computadora (Fase 6).
  const localProfiles: PanelProfile[] = noInternet && storeId && isDesktop()
    ? offlineProfiles(storeId).map((p) => ({ member_id: p.member_id, full_name: p.full_name, is_admin: p.is_admin, is_owner: p.is_owner, has_pin: true, locked_until: p.locked_until }))
    : []
  const offlineMode = noInternet && localProfiles.length > 0

  if (initializing) return <div className="grid min-h-dvh place-items-center bg-ink"><Spinner className="size-6 text-brand" /></div>
  if (userId) return <Navigate to="/" replace />
  if (!device) return <Navigate to="/ingresar" replace />

  const back = () => { setSelected(null); setPin(''); setError(null) }

  const loginOffline = async (memberId: string, code: string) => {
    await offlinePinLogin(device.storeId, memberId, code)
    navigate('/', { replace: true })
  }

  const submit = async (code: string) => {
    if (!selected || busy) return
    setBusy(true)
    setError(null)
    try {
      if (offlineMode) {
        await loginOffline(selected.member_id, code)
        return
      }
      try {
        const { userId: uid } = await pinLogin(device.token, selected.member_id, code)
        // Para poder entrar con este código si después se va el internet.
        await rememberPin(device.storeId, { member_id: selected.member_id, user_id: uid, full_name: selected.full_name, is_admin: selected.is_admin, is_owner: selected.is_owner }, code)
          .catch(() => undefined)
        navigate('/', { replace: true })
      } catch (e) {
        // Se fue el internet justo ahora: si esta persona ya entró antes aquí, se verifica en la computadora.
        if (e instanceof PinError && e.code === 'NETWORK' && offlineProfiles(device.storeId).some((p) => p.member_id === selected.member_id)) {
          await loginOffline(selected.member_id, code)
          return
        }
        if (e instanceof PinError && (e.code === 'LOCKED' || e.code === 'MEMBER')) forgetPin(device.storeId, selected.member_id)
        throw e
      }
    } catch (e) {
      setPin('')
      let text = e instanceof Error ? e.message : 'No fue posible ingresar.'
      if (e instanceof OfflinePinError) {
        if (e.code === 'WRONG_PIN' && e.attemptsLeft != null) {
          text = `Código incorrecto. ${e.attemptsLeft === 1 ? 'Queda 1 intento' : `Quedan ${e.attemptsLeft} intentos`} antes del bloqueo.`
        }
        if (e.code === 'LOCKED') {
          const m = minutesLeft(e.lockedUntil)
          text = `Demasiados intentos. Espere ${m ?? 'unos'} ${m === 1 ? 'minuto' : 'minutos'} e intente de nuevo.`
          setSelected((p) => (p ? { ...p, locked_until: e.lockedUntil } : p))
        }
        if (e.code === 'WIPED' || e.code === 'UNKNOWN') setSelected(null)
      }
      if (e instanceof PinError) {
        if (e.code === 'WRONG_PIN' && e.extra.attemptsLeft != null) {
          text = `Código incorrecto. ${e.extra.attemptsLeft === 1 ? 'Queda 1 intento' : `Quedan ${e.extra.attemptsLeft} intentos`} antes del bloqueo.`
        }
        if (e.code === 'LOCKED' && !e.extra.permanent) {
          const m = minutesLeft(e.extra.lockedUntil)
          text = `Demasiados intentos. Espere ${m ?? 'unos'} ${m === 1 ? 'minuto' : 'minutos'} e intente de nuevo.`
        }
        if (e.code === 'LOCKED' || e.code === 'MEMBER') void q.refetch()
        if (e.code === 'DEVICE') void q.refetch()
      }
      setError((prev) => ({ text, key: (prev?.key ?? 0) + 1 }))
    } finally {
      setBusy(false)
    }
  }

  const lockMinutes = selected ? minutesLeft(selected.locked_until) : null
  const permanentLock = !!selected?.locked_until && new Date(selected.locked_until).getFullYear() > 9000

  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-ink text-white">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-[0.06]"
        style={{ backgroundImage: 'repeating-linear-gradient(-45deg, #F5C400 0 2px, transparent 2px 22px)' }} />

      <header className="relative flex items-start justify-between gap-4 p-5 sm:p-8">
        <BrandMark subtitle={q.data?.store_name ?? device.storeName} />
        <Clock />
      </header>

      <main className="relative flex flex-1 flex-col items-center justify-center px-4 pb-10">
        {deviceRevoked ? (
          <div className="max-w-sm text-center">
            <ShieldCheck className="mx-auto mb-4 size-12 text-brand" aria-hidden="true" />
            <h1 className="text-2xl font-bold">Este equipo ya no está autorizado</h1>
            <p className="mt-2 text-white/60">El administrador debe ingresar con su correo y contraseña para volver a activarlo.</p>
            <Link to="/ingresar" onClick={() => clearDevice()} className="mt-6 inline-flex h-12 items-center gap-2 rounded-xl bg-brand px-6 font-semibold text-ink hover:bg-brand-hover">
              <LogIn className="size-5" /> Ingresar con correo
            </Link>
          </div>
        ) : !selected ? (
          <div className="w-full max-w-4xl">
            {signOutReason && (
              <p role="status" className="mx-auto mb-6 w-fit rounded-full bg-white/10 px-4 py-1.5 text-sm text-white/80" data-testid="panel-reason">
                <Lock className="mr-1.5 inline size-3.5 -translate-y-px" aria-hidden="true" />{signOutReason}
              </p>
            )}
            <h1 className="text-center text-2xl font-bold sm:text-3xl">¿Quién va a usar el sistema?</h1>
            <p className="mt-2 text-center text-white/60">Toque su nombre y escriba su código de 4 números.</p>
            {offlineMode && (
              <p role="status" className="mx-auto mt-5 flex w-fit max-w-xl items-start gap-2 rounded-xl bg-brand/15 px-4 py-2.5 text-sm text-white/90" data-testid="panel-offline">
                <WifiOff className="mt-0.5 size-4 shrink-0 text-brand" aria-hidden="true" />
                <span>Sin internet. Pueden entrar quienes ya entraron antes en esta computadora. Lo que hagan se envía al volver la conexión.</span>
              </p>
            )}
            {q.isLoading ? (
              <div className="mt-12 flex justify-center"><Spinner className="size-6 text-brand" /></div>
            ) : q.error && !offlineMode ? (
              <div className="mt-10 text-center">
                <p className="text-white/70">{q.error.message}</p>
                {noInternet && isDesktop() && (
                  <p className="mx-auto mt-2 max-w-md text-sm text-white/50">Sin internet solo pueden entrar quienes ya entraron antes con su código en esta computadora.</p>
                )}
                <button type="button" onClick={() => void q.refetch()} className="mt-4 inline-flex items-center gap-2 rounded-xl bg-white/10 px-4 py-2.5 font-medium hover:bg-white/20">
                  <RefreshCw className="size-4" /> Reintentar
                </button>
              </div>
            ) : (
              <ul className="mt-10 grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4" data-testid="profile-list">
                {(offlineMode ? localProfiles : q.data?.profiles ?? []).map((p) => {
                  const locked = !!p.locked_until
                  return (
                    <li key={p.member_id}>
                      <button type="button" onClick={() => { setSelected(p); setPin(''); setError(null) }}
                        className="group flex w-full flex-col items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-center transition hover:border-brand/60 hover:bg-white/[0.08] focus-visible:border-brand sm:p-6">
                        <Avatar p={p} />
                        <span className="min-w-0">
                          <span className="block truncate font-semibold sm:text-lg">{p.full_name}</span>
                          <span className={cn('mt-0.5 block text-xs sm:text-sm', p.is_admin ? 'text-brand' : 'text-white/50')}>
                            {p.is_owner ? 'Administrador principal' : p.is_admin ? 'Administrador' : 'Usuario'}
                          </span>
                        </span>
                        {(locked || !p.has_pin) && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-white/70">
                            {locked ? <><Lock className="size-3" /> Bloqueado</> : <><KeyRound className="size-3" /> Sin código</>}
                          </span>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        ) : (
          <div className="w-full max-w-sm text-center" data-testid="pin-screen">
            <button type="button" onClick={back} className="mb-6 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-white/60 hover:bg-white/10 hover:text-white">
              <ArrowLeft className="size-4" /> Cambiar de usuario
            </button>
            <div className="flex flex-col items-center">
              <Avatar p={selected} size="lg" />
              <h1 className="mt-4 text-2xl font-bold">{selected.full_name}</h1>
              <p className="text-sm text-white/50">{selected.is_owner ? 'Administrador principal' : selected.is_admin ? 'Administrador' : 'Usuario'}</p>
            </div>
            {!selected.has_pin ? (
              <p className="mt-8 rounded-xl bg-white/10 p-4 text-sm text-white/80">
                Este usuario aún no tiene código. Pídale al administrador que se lo asigne en «Usuarios».
              </p>
            ) : permanentLock ? (
              <p className="mt-8 rounded-xl bg-red-500/15 p-4 text-sm text-red-100">
                Usuario bloqueado por demasiados intentos. El administrador debe desbloquearlo en «Usuarios».
              </p>
            ) : (
              <>
                <p className={cn('mb-5 mt-6 min-h-10 text-sm', error ? 'text-red-300' : 'text-white/60')} role={error ? 'alert' : undefined} data-testid="pin-message">
                  {busy ? 'Verificando…' : error ? error.text : lockMinutes ? `Bloqueado por ${lockMinutes} ${lockMinutes === 1 ? 'minuto' : 'minutos'}.` : 'Escriba su código'}
                </p>
                <PinPad value={pin} onChange={setPin} onComplete={(v) => void submit(v)} disabled={busy} errorKey={error?.key ?? 0} />
              </>
            )}
          </div>
        )}
      </main>

      <footer className="relative flex flex-wrap items-center justify-center gap-x-6 gap-y-2 p-5 text-sm text-white/40">
        <Link to="/ingresar" className="inline-flex items-center gap-1.5 hover:text-white">
          <LogIn className="size-4" /> Ingresar con correo y contraseña
        </Link>
        <span>Desarrollado por TechWorld Studio</span>
      </footer>
    </div>
  )
}

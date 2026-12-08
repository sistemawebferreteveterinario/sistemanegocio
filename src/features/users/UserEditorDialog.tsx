import { useMemo, useState } from 'react'
import { Check, Crown, Eye, EyeOff, KeyRound, SlidersHorizontal } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { TextField } from '@/components/ui/Field'
import { Alert } from '@/components/ui/Alert'
import { useToast } from '@/components/ui/toastContext'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { AppError, toUserMessage } from '@/lib/errors'
import { cn } from '@/lib/cn'
import { setMemberPin } from '@/features/auth/pin.service'
import { AREAS, TEMPLATES, matchTemplate, pinProblem, toggle } from './access'
import { createPinUser, saveMemberAccess, saveMemberProfile, type StoreUser } from './users.service'

function PinInput({ label, value, onChange, show, error, autoFocus }: { label: string; value: string; onChange: (v: string) => void; show: boolean; error?: string; autoFocus?: boolean }) {
  return (
    <TextField label={label} value={value} inputMode="numeric" autoComplete="off" maxLength={4} autoFocus={autoFocus}
      type={show ? 'text' : 'password'} className="text-center font-mono text-lg tracking-[0.6em]" error={error}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 4))} />
  )
}

interface Props {
  storeId: string
  /** null = usuario nuevo */
  user: StoreUser | null
  /** Quien edita es este mismo usuario. */
  isSelf: boolean
  onClose: () => void
  onSaved: () => void
}

export function UserEditorDialog({ storeId, user, isSelf, onClose, onSaved }: Props) {
  const toast = useToast()
  const creating = user === null
  const [name, setName] = useState(user?.full_name ?? '')
  const [phone, setPhone] = useState(user?.phone ?? '')
  const [admin, setAdmin] = useState(user?.is_admin ?? false)
  const [perms, setPerms] = useState<Set<string>>(() => new Set(user && !user.is_admin ? user.permissions : TEMPLATES[0]!.permissions))
  const [pin, setPin] = useState('')
  const [pin2, setPin2] = useState('')
  const [showPin, setShowPin] = useState(false)
  const [changePin, setChangePin] = useState(creating)
  const [tried, setTried] = useState(false)
  const accessLocked = !!user && (user.is_owner || isSelf)
  const template = useMemo(() => matchTemplate(perms), [perms])

  const pinError = changePin ? (pin.length === 0 ? (creating ? 'Escriba un código de 4 números' : 'Escriba el nuevo código') : pinProblem(pin)) : null
  const pin2Error = changePin && !pinError && pin2 !== pin ? 'Los códigos no coinciden' : null
  const nameError = name.trim().length < 2 ? 'Escriba el nombre' : null
  const phoneError = !/^[0-9+\-\s()]*$/.test(phone) || phone.trim().length > 40 ? 'Solo números y símbolos telefónicos' : null
  // El teléfono del administrador principal solo lo cambia él mismo (desde «Mi perfil»).
  const canEditPhone = !!user && (!user.is_owner || isSelf)
  const permsError = !admin && perms.size === 0 ? 'Marque al menos un permiso' : null
  // El código del administrador principal solo lo cambia él mismo (desde «Mi perfil»).
  const canChangePin = !user || (!user.is_owner && !isSelf)

  const save = useSafeMutation({
    mutationFn: async () => {
      setTried(true)
      if (nameError || (canEditPhone && phoneError) || pinError || pin2Error || (!accessLocked && permsError)) throw new AppError('Revise los datos marcados en rojo.')
      const input = { storeId, fullName: name.trim(), admin, permissions: [...perms] }
      if (creating) {
        await createPinUser({ ...input, pin })
        return
      }
      if (accessLocked) await saveMemberAccess(user.member_id, { ...input, admin: user.is_admin, permissions: user.permissions })
      else await saveMemberAccess(user.member_id, input)
      if (canEditPhone && phone.trim() !== (user.phone ?? '')) await saveMemberProfile(storeId, user.member_id, name, phone)
      if (changePin) await setMemberPin(storeId, user.member_id, pin)
    },
    onSuccess: () => {
      toast.success(creating ? `${name.trim()} ya puede entrar con su código.` : 'Cambios guardados.')
      onSaved()
    },
  })

  return (
    <Dialog open size="xl" onClose={onClose} busy={save.isPending}
      title={creating ? 'Agregar usuario' : `Editar · ${user.full_name}`}
      description={creating ? 'La persona entrará tocando su nombre en el panel y escribiendo su código.' : undefined}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose} disabled={save.isPending}>Cancelar</Button>
          <Button loading={save.isPending} icon={<Check className="size-4" />} onClick={() => save.mutate()} data-testid="save-user">
            {creating ? 'Crear usuario' : 'Guardar cambios'}
          </Button>
        </>
      )}>
      <div className="space-y-6">
        {save.error && <Alert tone="error">{toUserMessage(save.error)}</Alert>}

        <section className="grid gap-4 sm:grid-cols-2">
          <TextField label="Nombre" value={name} maxLength={60} autoFocus={creating} placeholder="Ej. María López"
            error={tried ? nameError ?? undefined : undefined} onChange={(e) => setName(e.target.value)} />
          {canEditPhone && (
            <TextField label="Teléfono" type="tel" value={phone} maxLength={40} placeholder="Opcional" data-testid="user-phone"
              error={tried ? phoneError ?? undefined : undefined} onChange={(e) => setPhone(e.target.value)} />
          )}
          <div>
            {!changePin ? (
              canChangePin ? (
                <div className="flex h-full items-end">
                  <Button variant="secondary" icon={<KeyRound className="size-4" />} onClick={() => setChangePin(true)} className="w-full sm:w-auto">
                    Cambiar su código
                  </Button>
                </div>
              ) : (
                <p className="pt-7 text-sm text-gray-500">{isSelf ? 'Su propio código se cambia en «Mi perfil».' : 'Solo el administrador principal puede cambiar su código.'}</p>
              )
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <PinInput label={creating ? 'Código (4 números)' : 'Nuevo código'} value={pin} onChange={setPin} show={showPin} error={tried ? pinError ?? undefined : undefined} />
                <div className="relative">
                  <PinInput label="Repetir código" value={pin2} onChange={setPin2} show={showPin} error={tried ? pin2Error ?? undefined : undefined} />
                  <button type="button" onClick={() => setShowPin((v) => !v)} className="absolute right-2 top-[30px] rounded p-1.5 text-gray-500 hover:text-ink" aria-label={showPin ? 'Ocultar código' : 'Mostrar código'}>
                    {showPin ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>

        <section>
          <h3 className="mb-3 text-sm font-semibold text-graphite">¿Qué puede hacer?</h3>
          {accessLocked ? (
            <Alert tone="info">
              {user.is_owner ? 'El administrador principal siempre tiene control total.' : 'Por seguridad, nadie puede cambiar sus propios permisos.'}
            </Alert>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Tipo de acceso">
                {[
                  { v: true, icon: Crown, t: 'Administrador', d: 'Control total, incluso gestionar usuarios.' },
                  { v: false, icon: SlidersHorizontal, t: 'Permisos a la medida', d: 'Usted elige a qué lugares entra y qué hace.' },
                ].map((o) => (
                  <button key={o.t} type="button" role="radio" aria-checked={admin === o.v} onClick={() => setAdmin(o.v)}
                    className={cn('flex items-start gap-3 rounded-xl border p-4 text-left transition',
                      admin === o.v ? 'border-ink bg-ink text-white' : 'border-line bg-white hover:border-gray-300')}>
                    <o.icon className={cn('mt-0.5 size-5 shrink-0', admin === o.v ? 'text-brand' : 'text-graphite')} />
                    <span>
                      <span className="block font-semibold">{o.t}</span>
                      <span className={cn('block text-sm', admin === o.v ? 'text-white/70' : 'text-gray-500')}>{o.d}</span>
                    </span>
                  </button>
                ))}
              </div>

              {!admin && (
                <div className="mt-5">
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <span className="text-sm text-gray-500">Empezar con:</span>
                    {TEMPLATES.map((t) => (
                      <button key={t.key} type="button" title={t.description} onClick={() => setPerms(new Set(t.permissions))}
                        className={cn('rounded-full border px-3 py-1 text-sm font-medium transition',
                          template === t.key ? 'border-brand bg-brand text-ink' : 'border-line bg-white hover:bg-mist')}>
                        {t.label}
                      </button>
                    ))}
                    <button type="button" onClick={() => setPerms(new Set())} className="rounded-full px-3 py-1 text-sm text-gray-500 hover:bg-mist">Quitar todo</button>
                  </div>
                  {tried && permsError && <p className="mb-2 text-sm text-red-600">{permsError}</p>}
                  <div className="grid gap-3 md:grid-cols-2" data-testid="permission-matrix">
                    {AREAS.map((area) => {
                      const on = perms.has(area.enter.code)
                      return (
                        <fieldset key={area.key} className={cn('rounded-xl border p-3 transition', on ? 'border-brand/60 bg-brand-soft/40' : 'border-line bg-white')}>
                          <legend className="sr-only">{area.title}</legend>
                          <label className="flex cursor-pointer items-center justify-between gap-3">
                            <span>
                              <span className="block font-semibold">{area.title}</span>
                              <span className="block text-xs text-gray-500">{area.enter.label}</span>
                            </span>
                            <input type="checkbox" role="switch" checked={on} aria-label={`Entrar a ${area.title}`}
                              onChange={(e) => setPerms((p) => toggle(p, area, area.enter.code, e.target.checked))}
                              className="peer sr-only" />
                            <span aria-hidden="true" className={cn('relative h-6 w-11 shrink-0 rounded-full transition peer-focus-visible:ring-2 peer-focus-visible:ring-brand',
                              on ? 'bg-ink' : 'bg-gray-300')}>
                              <span className={cn('absolute top-0.5 size-5 rounded-full bg-white shadow transition-all', on ? 'left-[22px] bg-brand' : 'left-0.5')} />
                            </span>
                          </label>
                          {area.actions.length > 0 && (
                            <ul className="mt-2 space-y-1 border-t border-line/70 pt-2">
                              {area.actions.map((a) => (
                                <li key={a.code}>
                                  <label className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-sm hover:bg-white/70">
                                    <input type="checkbox" checked={perms.has(a.code)} className="size-4 accent-[#171717]"
                                      onChange={(e) => setPerms((p) => toggle(p, area, a.code, e.target.checked))} />
                                    {a.label}
                                  </label>
                                </li>
                              ))}
                            </ul>
                          )}
                        </fieldset>
                      )
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </Dialog>
  )
}

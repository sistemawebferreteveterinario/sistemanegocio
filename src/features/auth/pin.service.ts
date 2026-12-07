import { FunctionsHttpError } from '@supabase/supabase-js'
import { z } from 'zod'
import { getSupabase } from '@/lib/supabase'
import { AppError } from '@/lib/errors'

/** Error del ingreso con código, con el motivo para mostrar en pantalla. */
export class PinError extends AppError {
  readonly extra: { attemptsLeft?: number | null; lockedUntil?: string | null; permanent?: boolean }
  constructor(message: string, code: string, extra: PinError['extra'] = {}) {
    super(message, code)
    this.extra = extra
  }
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabase().functions.invoke<T>('pin-auth', { body })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      let b: { error?: string; code?: string; attempts_left?: number | null; locked_until?: string | null; permanent?: boolean } = {}
      try { b = await error.context.json() } catch { /* sin cuerpo */ }
      throw new PinError(b.error ?? 'No fue posible completar el ingreso.', b.code ?? 'ERROR', {
        attemptsLeft: b.attempts_left, lockedUntil: b.locked_until, permanent: b.permanent,
      })
    }
    throw new PinError('No hay conexión con el servidor. Revise el internet e intente de nuevo.', 'NETWORK')
  }
  if (!data) throw new PinError('Respuesta vacía del servidor.', 'ERROR')
  return data
}

const profilesSchema = z.object({
  store_id: z.string().uuid(),
  store_name: z.string(),
  logo_path: z.string().nullable().optional(),
  profiles: z.array(z.object({
    member_id: z.string().uuid(),
    full_name: z.string(),
    is_admin: z.boolean(),
    is_owner: z.boolean(),
    has_pin: z.boolean(),
    locked_until: z.string().nullable(),
  })),
})
export type DeviceProfiles = z.infer<typeof profilesSchema>
export type PanelProfile = DeviceProfiles['profiles'][number]

export async function fetchDeviceProfiles(token: string): Promise<DeviceProfiles> {
  const data = await call<unknown>({ action: 'profiles', device_token: token })
  const parsed = profilesSchema.safeParse(data)
  if (!parsed.success) throw new PinError('Respuesta del servidor con formato inesperado.', 'ERROR')
  return parsed.data
}

/** Verifica el código en el servidor y abre la sesión de ese usuario en este equipo. */
export async function pinLogin(token: string, memberId: string, pin: string): Promise<{ userId: string }> {
  const s = await call<{ access_token: string; refresh_token: string }>({ action: 'login', device_token: token, member_id: memberId, pin })
  const { data, error } = await getSupabase().auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token })
  if (error || !data.user) throw new PinError('No fue posible abrir la sesión. Intente de nuevo.', 'ERROR')
  return { userId: data.user.id }
}

/** Autoriza este equipo (requiere sesión de administrador con correo). */
export async function registerDevice(storeId: string, name: string): Promise<{ device_token: string; store_name: string }> {
  return call({ action: 'register_device', store_id: storeId, name })
}

/** Crear o cambiar un código (el propio o, con «Usuarios», el de otro). */
export async function setMemberPin(storeId: string, memberId: string, pin: string): Promise<void> {
  const { error } = await getSupabase().rpc('set_member_pin', { p_store_id: storeId, p_member_id: memberId, p_pin: pin })
  if (error) throw error
}

/** Nombre sugerido para el equipo: «Windows · Chrome». */
export function deviceLabel(): string {
  const ua = navigator.userAgent
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Equipo'
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Navegador'
  return `${os} · ${br}`
}

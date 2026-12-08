import { FunctionsHttpError } from '@supabase/supabase-js'
import { z } from 'zod'
import { getSupabase } from '@/lib/supabase'
import { AppError, unwrap } from '@/lib/errors'

const userSchema = z.object({
  member_id: z.string().uuid(),
  user_id: z.string().uuid(),
  full_name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable().optional(),
  active: z.boolean(),
  is_owner: z.boolean(),
  login_kind: z.enum(['email', 'pin']),
  is_admin: z.boolean(),
  role_name: z.string(),
  has_pin: z.boolean(),
  pin_failed_attempts: z.number(),
  locked: z.boolean(),
  locked_until: z.string().nullable(),
  last_login_at: z.string().nullable(),
  created_at: z.string(),
  permissions: z.array(z.string()),
})
export type StoreUser = z.infer<typeof userSchema>

export async function fetchStoreUsers(storeId: string): Promise<StoreUser[]> {
  const { data, error } = await getSupabase().rpc('list_store_users', { p_store_id: storeId })
  if (error) throw error
  const parsed = z.array(userSchema).safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta de usuarios con formato inesperado.')
  return parsed.data
}

export async function fetchPermissionCatalog() {
  return unwrap(await getSupabase().from('permissions').select('code, module, description, sort_order').order('sort_order'))
}
export type PermissionRow = Awaited<ReturnType<typeof fetchPermissionCatalog>>[number]

export interface AccessInput {
  storeId: string
  fullName: string
  admin: boolean
  permissions: string[]
}

/** Nuevo usuario que entra solo con su código (Edge Function `admin-users`). */
export async function createPinUser(input: AccessInput & { pin: string }): Promise<void> {
  const { error } = await getSupabase().functions.invoke('admin-users', {
    body: { action: 'create_profile', store_id: input.storeId, full_name: input.fullName, pin: input.pin, admin: input.admin, permissions: input.admin ? [] : input.permissions },
  })
  if (error) throw await functionError(error)
}

export async function saveMemberAccess(memberId: string, input: AccessInput): Promise<void> {
  const { error } = await getSupabase().rpc('save_member_access', {
    p_store_id: input.storeId, p_member_id: memberId, p_full_name: input.fullName, p_admin: input.admin,
    p_permissions: input.admin ? [] : input.permissions,
  })
  if (error) throw error
}

/** Nombre y teléfono (solo el administrador; el servidor lo verifica). */
export async function saveMemberProfile(storeId: string, memberId: string, fullName: string, phone: string): Promise<void> {
  const { error } = await getSupabase().rpc('save_member_profile', {
    p_store_id: storeId, p_member_id: memberId, p_full_name: fullName.trim(), p_phone: phone.trim(),
  })
  if (error) throw error
}

export async function setMemberActive(storeId: string, memberId: string, active: boolean): Promise<void> {
  const { error } = await getSupabase().rpc('set_member_active', { p_store_id: storeId, p_member_id: memberId, p_active: active })
  if (error) throw error
}

export async function unlockMember(storeId: string, memberId: string): Promise<void> {
  const { error } = await getSupabase().rpc('unlock_member_pin', { p_store_id: storeId, p_member_id: memberId })
  if (error) throw error
}

export async function fetchDevices(storeId: string) {
  return unwrap(await getSupabase().from('pos_devices').select('id, name, created_at, last_used_at, revoked_at, invoice_series, register_id')
    .eq('store_id', storeId).is('revoked_at', null).order('created_at', { ascending: false }))
}
export type DeviceRow = Awaited<ReturnType<typeof fetchDevices>>[number]

export interface DeviceConfig { name: string; registerId: string | null; series: string }

/** Formato de la serie de factura del equipo (igual que en el servidor). */
export function seriesProblem(series: string, onlinePrefix: string | null): string | null {
  const s = series.trim().toUpperCase()
  if (!s) return null
  if (!/^[A-Z][A-Z0-9]{0,5}$/.test(s)) return 'Debe empezar con una letra y tener hasta 6 letras o números (ej.: F1).'
  if (onlinePrefix && s === onlinePrefix.toUpperCase()) return `La serie ${s} ya la usan las ventas en línea. Use otra, por ejemplo ${s}1.`
  return null
}

export async function configureDevice(storeId: string, deviceId: string, c: DeviceConfig): Promise<void> {
  const { error } = await getSupabase().rpc('configure_pos_device', {
    p_store_id: storeId, p_device_id: deviceId, p_name: c.name.trim(),
    // Vacío = sin caja / sin serie. Los tipos generados no admiten null, pero la función sí.
    p_register_id: c.registerId as string, p_series: (c.series.trim().toUpperCase() || null) as string,
  })
  if (error) throw error
}

export async function revokeDevice(storeId: string, deviceId: string): Promise<void> {
  const { error } = await getSupabase().rpc('revoke_pos_device', { p_store_id: storeId, p_device_id: deviceId })
  if (error) throw error
}

async function functionError(error: unknown): Promise<AppError> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = (await error.context.json()) as { error?: string }
      if (body.error) return new AppError(body.error)
    } catch {
      /* cuerpo no JSON */
    }
  }
  const msg = (error as { message?: string } | null)?.message ?? ''
  if (/Failed to send a request|Failed to fetch|not found/i.test(msg)) {
    return new AppError('El servicio de usuarios no está disponible. Revise su conexión a internet.')
  }
  return new AppError('No fue posible completar la operación de usuarios.')
}

export async function fetchDeviceSetupData(storeId: string) {
  const supa = getSupabase()
  const [regs, settings] = await Promise.all([
    supa.from('cash_registers').select('id, name').eq('store_id', storeId).eq('active', true).order('name'),
    supa.from('business_settings').select('invoice_prefix').eq('store_id', storeId).maybeSingle(),
  ])
  return { registers: unwrap(regs), invoicePrefix: unwrap(settings)?.invoice_prefix ?? null }
}

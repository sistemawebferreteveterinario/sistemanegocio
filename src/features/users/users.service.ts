import { FunctionsHttpError } from '@supabase/supabase-js'
import { getSupabase } from '@/lib/supabase'
import { AppError, unwrap } from '@/lib/errors'

export async function fetchMembers(storeId: string) {
  return unwrap(
    await getSupabase()
      .from('store_members')
      .select('id, user_id, active, created_at, role_id, profile:profiles(full_name, email, phone), role:roles(id, code, name, is_system)')
      .eq('store_id', storeId)
      .order('created_at', { ascending: true }),
  )
}
export type MemberRow = Awaited<ReturnType<typeof fetchMembers>>[number]

export async function fetchRoles(storeId: string) {
  return unwrap(
    await getSupabase()
      .from('roles')
      .select('id, code, name, description, is_system, role_permissions(permission_code)')
      .eq('store_id', storeId)
      .order('is_system', { ascending: false })
      .order('name'),
  )
}
export type RoleRow = Awaited<ReturnType<typeof fetchRoles>>[number]

export async function fetchPermissionCatalog() {
  return unwrap(await getSupabase().from('permissions').select('code, module, description, sort_order').order('sort_order'))
}
export type PermissionRow = Awaited<ReturnType<typeof fetchPermissionCatalog>>[number]

export async function updateMember(memberId: string, roleId: string, active: boolean): Promise<void> {
  const { error } = await getSupabase().rpc('update_store_member', { p_member_id: memberId, p_role_id: roleId, p_active: active })
  if (error) throw error
}

export interface SaveRoleInput {
  storeId: string
  roleId: string | null
  code: string
  name: string
  description: string
  permissions: string[]
}

export async function saveRole(input: SaveRoleInput): Promise<string> {
  const { data, error } = await getSupabase().rpc('save_role', {
    p_store_id: input.storeId,
    // La RPC acepta NULL para crear un rol nuevo (los tipos generados no expresan parámetros NULL).
    p_role_id: input.roleId as string,
    p_code: input.code,
    p_name: input.name,
    p_description: input.description,
    p_permissions: input.permissions,
  })
  if (error) throw error
  return data
}

export interface CreateUserInput {
  store_id: string
  email: string
  full_name: string
  role_id: string
  password: string
}

/**
 * Crea (o vincula) un usuario mediante la Edge Function `admin-users`.
 * La clave service_role vive solo en el servidor de Supabase; el frontend
 * envía el JWT del administrador y la función verifica users.manage.
 */
export async function createUser(input: CreateUserInput): Promise<{ user_id: string; existing: boolean }> {
  const { data, error } = await getSupabase().functions.invoke<{ user_id: string; existing: boolean }>('admin-users', {
    body: { action: 'create_user', ...input },
  })
  if (error) throw await functionError(error)
  if (!data) throw new AppError('Respuesta vacía del servidor.')
  return data
}

export async function resetMemberPassword(storeId: string, userId: string, password: string): Promise<void> {
  const { error } = await getSupabase().functions.invoke('admin-users', {
    body: { action: 'reset_password', store_id: storeId, user_id: userId, password },
  })
  if (error) throw await functionError(error)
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
    return new AppError('El servicio de usuarios no está disponible. Verifique que la Edge Function "admin-users" esté desplegada.')
  }
  return new AppError('No fue posible completar la operación de usuarios.')
}

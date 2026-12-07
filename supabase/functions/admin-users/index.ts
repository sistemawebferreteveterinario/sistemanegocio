// =====================================================================
// Edge Function: admin-users
// Crea usuarios en Supabase Auth y los vincula a un establecimiento, o
// asigna contraseñas temporales. Es el ÚNICO lugar que usa la service_role,
// que Supabase inyecta como variable de entorno del servidor (nunca llega
// al navegador).
//
// Seguridad:
//  * Verifica el JWT del solicitante (verify_jwt + getUser).
//  * Verifica en PostgreSQL que el solicitante tenga users.manage en la tienda.
//  * reset_password solo procede si TODAS las membresías del usuario objetivo
//    pertenecen a tiendas donde el solicitante tiene users.manage (evita que
//    el admin de una tienda tome control de usuarios de otra).
//  * Respuestas de error genéricas; no se registran contraseñas ni tokens.
// =====================================================================
import { createClient } from 'npm:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

function corsHeaders(origin: string | null): HeadersInit {
  const allow = ALLOWED_ORIGINS.length === 0 ? '*' : origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0]!
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  }
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), 'Content-Type': 'application/json' },
  })
}

function validPassword(p: unknown): p is string {
  return typeof p === 'string' && p.length >= 10 && p.length <= 72 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p)
}

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
})

async function hasPermission(userId: string, storeId: string, perm: string): Promise<boolean> {
  const { data, error } = await admin.rpc('svc_user_has_permission', { p_user: userId, p_store: storeId, p_perm: perm })
  if (error) throw error
  return data === true
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin')
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(origin) })
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405, origin)

  try {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    if (!token) return json({ error: 'Sesión requerida' }, 401, origin)
    const { data: userData, error: userError } = await admin.auth.getUser(token)
    if (userError || !userData.user) return json({ error: 'Sesión no válida o expirada' }, 401, origin)
    const actorId = userData.user.id

    let body: Record<string, unknown>
    try {
      body = await req.json()
    } catch {
      return json({ error: 'Solicitud no válida' }, 400, origin)
    }
    const action = body.action
    const storeId = body.store_id
    if (typeof storeId !== 'string' || !UUID_RE.test(storeId)) return json({ error: 'Establecimiento no válido' }, 400, origin)
    if (!(await hasPermission(actorId, storeId, 'users.manage'))) {
      return json({ error: 'No tiene permiso para gestionar usuarios' }, 403, origin)
    }

    if (action === 'create_user') {
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
      const fullName = typeof body.full_name === 'string' ? body.full_name.trim().slice(0, 120) : ''
      const roleId = body.role_id
      if (!EMAIL_RE.test(email) || email.length > 254) return json({ error: 'Correo no válido' }, 400, origin)
      if (fullName.length < 3) return json({ error: 'Nombre no válido' }, 400, origin)
      if (typeof roleId !== 'string' || !UUID_RE.test(roleId)) return json({ error: 'Rol no válido' }, 400, origin)

      const { data: existingId, error: findError } = await admin.rpc('svc_find_user_by_email', { p_email: email })
      if (findError) throw findError

      let userId = existingId as string | null
      let created = false
      if (!userId) {
        if (!validPassword(body.password)) {
          return json({ error: 'La contraseña temporal debe tener 10+ caracteres con mayúscula, minúscula y número' }, 400, origin)
        }
        const { data: createdUser, error: createError } = await admin.auth.admin.createUser({
          email,
          password: body.password,
          email_confirm: true,
          user_metadata: { full_name: fullName },
        })
        if (createError || !createdUser.user) {
          return json({ error: 'No fue posible crear el usuario en el sistema de autenticación' }, 400, origin)
        }
        userId = createdUser.user.id
        created = true
      }

      const { error: memberError } = await admin.rpc('svc_add_store_member', {
        p_store: storeId,
        p_user: userId,
        p_role: roleId,
        p_actor: actorId,
        p_full_name: fullName,
      })
      if (memberError) {
        if (created) await admin.auth.admin.deleteUser(userId) // compensación: no dejar usuarios huérfanos
        if (memberError.code === '23505') return json({ error: 'Ese usuario ya pertenece a este establecimiento' }, 409, origin)
        return json({ error: 'No fue posible vincular el usuario al establecimiento' }, 400, origin)
      }
      return json({ user_id: userId, existing: !created }, 200, origin)
    }

    // Usuario que entra solo con código de 4 dígitos (sin correo propio).
    // Se crea con un correo interno no entregable y una contraseña aleatoria
    // que nadie conoce: solo puede ingresar con su código desde un equipo autorizado.
    if (action === 'create_profile') {
      const fullName = typeof body.full_name === 'string' ? body.full_name.trim().slice(0, 60) : ''
      const pin = body.pin
      const isAdmin = body.admin === true
      const perms = Array.isArray(body.permissions) ? body.permissions.filter((p): p is string => typeof p === 'string' && /^[a-z_.]{3,40}$/.test(p)).slice(0, 100) : []
      if (fullName.length < 2) return json({ error: 'Escriba el nombre del usuario' }, 400, origin)
      if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) return json({ error: 'El código debe tener exactamente 4 números' }, 400, origin)
      if (!isAdmin && perms.length === 0) return json({ error: 'Marque al menos un permiso' }, 400, origin)

      const random = crypto.getRandomValues(new Uint8Array(32))
      const password = btoa(String.fromCharCode(...random))
      const { data: createdUser, error: createError } = await admin.auth.admin.createUser({
        email: `perfil-${crypto.randomUUID()}@pin.invalid`,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, pin_profile: true },
      })
      if (createError || !createdUser.user) return json({ error: 'No fue posible crear el usuario' }, 400, origin)
      const userId = createdUser.user.id
      const { data: memberId, error: memberError } = await admin.rpc('svc_create_pin_member', {
        p_store: storeId, p_user: userId, p_actor: actorId, p_full_name: fullName, p_pin: pin, p_admin: isAdmin, p_permissions: perms,
      })
      if (memberError) {
        await admin.auth.admin.deleteUser(userId) // compensación: no dejar usuarios huérfanos
        const msg = memberError.code === '23514' || memberError.code === '23503' ? memberError.message : 'No fue posible registrar el usuario'
        return json({ error: msg }, 400, origin)
      }
      return json({ member_id: memberId, user_id: userId }, 200, origin)
    }

    if (action === 'reset_password') {
      const targetId = body.user_id
      if (typeof targetId !== 'string' || !UUID_RE.test(targetId)) return json({ error: 'Usuario no válido' }, 400, origin)
      if (targetId === actorId) return json({ error: 'Use "Mi perfil" para cambiar su propia contraseña' }, 400, origin)
      if (!validPassword(body.password)) {
        return json({ error: 'La contraseña debe tener 10+ caracteres con mayúscula, minúscula y número' }, 400, origin)
      }
      const { data: memberships, error: mError } = await admin.from('store_members').select('store_id').eq('user_id', targetId)
      if (mError) throw mError
      if (!memberships?.some((m) => m.store_id === storeId)) return json({ error: 'El usuario no pertenece a este establecimiento' }, 404, origin)
      for (const m of memberships) {
        if (!(await hasPermission(actorId, m.store_id, 'users.manage'))) {
          return json({ error: 'El usuario pertenece a otros establecimientos; solo su administrador común puede cambiar la contraseña' }, 403, origin)
        }
      }
      const { error: updError } = await admin.auth.admin.updateUserById(targetId, { password: body.password })
      if (updError) return json({ error: 'No fue posible actualizar la contraseña' }, 400, origin)
      await admin.from('audit_logs').insert({
        store_id: storeId,
        user_id: actorId,
        action: 'member.password_reset',
        entity: 'auth.users',
        entity_id: targetId,
        details: {},
      })
      return json({ ok: true }, 200, origin)
    }

    return json({ error: 'Acción no reconocida' }, 400, origin)
  } catch (_e) {
    // No se registra el cuerpo de la solicitud (contiene contraseñas).
    console.error('admin-users: error interno')
    return json({ error: 'Error interno del servicio de usuarios' }, 500, origin)
  }
})

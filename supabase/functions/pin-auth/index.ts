// =====================================================================
// Edge Function: pin-auth
// Ingreso con código de 4 dígitos desde un equipo autorizado.
//
//  * register_device  → requiere la sesión (JWT) de un administrador que
//    acaba de entrar con correo y contraseña. Genera un token aleatorio para
//    el equipo; en la base de datos solo se guarda su hash SHA-256.
//  * profiles         → con el token del equipo, lista los perfiles activos
//    (nombre y si es administrador; sin correos).
//  * login            → con el token del equipo + perfil + código. El código
//    se verifica en PostgreSQL (bcrypt, bloqueo por intentos). Si es
//    correcto, se emite una sesión normal de Supabase para ese usuario.
//
// verify_jwt = false: el panel se usa sin sesión; cada acción hace su propia
// verificación. La service_role solo existe aquí (variable del servidor).
// No se registran códigos, tokens ni sesiones.
// =====================================================================
import { createClient } from 'npm:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!
const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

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
    headers: { ...corsHeaders(origin), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } })

function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin')
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(origin) })
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405, origin)

  let body: Record<string, unknown>
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Solicitud no válida' }, 400, origin)
  }

  try {
    const action = body.action

    if (action === 'register_device') {
      const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
      const { data: userData, error: userError } = await admin.auth.getUser(jwt)
      if (userError || !userData.user) return json({ error: 'Ingrese con su correo y contraseña para autorizar este equipo' }, 401, origin)
      const storeId = body.store_id
      if (typeof storeId !== 'string' || !UUID_RE.test(storeId)) return json({ error: 'Establecimiento no válido' }, 400, origin)
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : ''
      const token = newToken()
      const { data, error } = await admin.rpc('svc_register_device', {
        p_user: userData.user.id, p_store: storeId, p_token_hash: await sha256Hex(token), p_name: name || 'Equipo',
      })
      if (error) {
        if (error.code === '42501') return json({ error: 'Solo un administrador puede autorizar este equipo' }, 403, origin)
        throw error
      }
      return json({ device_token: token, store_name: (data as { store_name: string }).store_name }, 200, origin)
    }

    const token = body.device_token
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) return json({ error: 'Equipo no autorizado', code: 'DEVICE' }, 401, origin)
    const tokenHash = await sha256Hex(token)

    if (action === 'profiles') {
      const { data, error } = await admin.rpc('svc_device_profiles', { p_token_hash: tokenHash })
      if (error) throw error
      if (!data) return json({ error: 'Este equipo ya no está autorizado. Ingrese con correo y contraseña.', code: 'DEVICE' }, 401, origin)
      return json(data, 200, origin)
    }

    if (action === 'login') {
      const memberId = body.member_id
      const pin = body.pin
      if (typeof memberId !== 'string' || !UUID_RE.test(memberId)) return json({ error: 'Perfil no válido' }, 400, origin)
      if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) return json({ error: 'El código tiene 4 números', code: 'WRONG_PIN' }, 400, origin)

      const { data, error } = await admin.rpc('svc_pin_check', { p_token_hash: tokenHash, p_member_id: memberId, p_pin: pin })
      if (error) throw error
      const r = data as { ok: boolean; reason?: string; email?: string; attempts_left?: number; locked_until?: string; permanent?: boolean }
      if (!r.ok) {
        switch (r.reason) {
          case 'device': return json({ error: 'Este equipo ya no está autorizado. Ingrese con correo y contraseña.', code: 'DEVICE' }, 401, origin)
          case 'member': return json({ error: 'Este usuario ya no está activo', code: 'MEMBER' }, 403, origin)
          case 'no_pin': return json({ error: 'Este usuario aún no tiene código. Pídale al administrador que se lo asigne.', code: 'NO_PIN' }, 403, origin)
          case 'locked': return json({ error: r.permanent ? 'Usuario bloqueado por demasiados intentos. El administrador debe desbloquearlo.' : 'Demasiados intentos. Espere unos minutos.', code: 'LOCKED', locked_until: r.permanent ? null : r.locked_until, permanent: !!r.permanent }, 423, origin)
          default: return json({ error: 'Código incorrecto', code: 'WRONG_PIN', attempts_left: r.attempts_left ?? null }, 401, origin)
        }
      }

      // Sesión normal de Supabase para ese usuario (el enlace nunca se envía por correo).
      const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: 'magiclink', email: r.email! })
      if (linkError || !link.properties?.hashed_token) throw linkError ?? new Error('link')
      const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } })
      const { data: verified, error: verifyError } = await anon.auth.verifyOtp({ type: 'magiclink', token_hash: link.properties.hashed_token })
      if (verifyError || !verified.session) throw verifyError ?? new Error('session')
      return json({ access_token: verified.session.access_token, refresh_token: verified.session.refresh_token }, 200, origin)
    }

    return json({ error: 'Acción no reconocida' }, 400, origin)
  } catch (_e) {
    console.error('pin-auth: error interno')
    return json({ error: 'Error interno del servicio de ingreso' }, 500, origin)
  }
})

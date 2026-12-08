// =====================================================================
// Edge Function: product-lookup
// Busca un código de barras en bases de datos públicas y gratuitas de
// productos (Open Food Facts y sus bases hermanas: mascotas, productos y
// belleza) para proponer nombre, marca, descripción y foto al registrar un
// producto nuevo.
//
// Seguridad:
//  * Requiere sesión (JWT) y que el usuario pueda gestionar productos en la
//    tienda indicada (products.manage).
//  * Solo envía a esas bases el código de barras; ningún dato del negocio.
//  * La foto solo se descarga de los servidores de imágenes de esas bases,
//    por https, con tamaño y tipo limitados.
//  * No inventa datos: si ninguna base conoce el código responde found=false.
// =====================================================================
import { createClient } from 'npm:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean)

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CODE_RE = /^[0-9]{8,14}$/
const USER_AGENT = 'SistemaPOS/1.0 (registro de productos)'
const MAX_IMAGE_BYTES = 3 * 1024 * 1024

const SOURCES = [
  { name: 'Open Food Facts', api: 'https://world.openfoodfacts.org', images: 'images.openfoodfacts.org' },
  { name: 'Open Pet Food Facts', api: 'https://world.openpetfoodfacts.org', images: 'images.openpetfoodfacts.org' },
  { name: 'Open Products Facts', api: 'https://world.openproductsfacts.org', images: 'images.openproductsfacts.org' },
  { name: 'Open Beauty Facts', api: 'https://world.openbeautyfacts.org', images: 'images.openbeautyfacts.org' },
] as const
const IMAGE_HOSTS = new Set<string>(SOURCES.map((s) => s.images))
const FIELDS = 'product_name,product_name_es,generic_name,generic_name_es,brands,quantity,image_front_url,image_url'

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
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(origin), 'Content-Type': 'application/json' } })
}

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } })

/** Texto limpio: sin etiquetas ni caracteres de control, recortado. */
function clean(v: unknown, max: number): string {
  if (typeof v !== 'string') return ''
  return v.replace(/<[^>]*>/g, ' ').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

async function fetchWithTimeout(url: string, ms: number): Promise<Response> {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), ms)
  try {
    return await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json, image/*' }, signal: ctrl.signal, redirect: 'follow' })
  } finally {
    clearTimeout(t)
  }
}

interface Found { source: string; name: string; brand: string; quantity: string; description: string; imageUrl: string | null }

async function lookup(source: (typeof SOURCES)[number], code: string): Promise<Found | null> {
  try {
    const res = await fetchWithTimeout(`${source.api}/api/v2/product/${code}.json?fields=${FIELDS}`, 7000)
    if (!res.ok) return null
    const body = await res.json() as { status?: number; product?: Record<string, unknown> }
    const p = body.product
    if (body.status !== 1 || !p) return null
    const name = clean(p.product_name_es, 140) || clean(p.product_name, 140)
    if (!name) return null
    const brand = clean(p.brands, 80).split(',')[0]!.trim()
    const quantity = clean(p.quantity, 40).replace(/\s+e$/i, '') // «e»: peso estimado (norma europea)
    const description = clean(p.generic_name_es, 300) || clean(p.generic_name, 300)
    let imageUrl: string | null = null
    for (const raw of [p.image_front_url, p.image_url]) {
      if (typeof raw !== 'string') continue
      try {
        const u = new URL(raw)
        if (u.protocol === 'https:' && IMAGE_HOSTS.has(u.hostname)) { imageUrl = u.toString(); break }
      } catch { /* dirección inválida */ }
    }
    return { source: source.name, name, brand, quantity, description, imageUrl }
  } catch {
    return null
  }
}

async function downloadImage(url: string): Promise<{ type: string; base64: string } | null> {
  try {
    const res = await fetchWithTimeout(url, 8000)
    if (!res.ok) return null
    const finalHost = new URL(res.url).hostname
    if (!IMAGE_HOSTS.has(finalHost)) return null
    const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim()
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) return null
    const buf = new Uint8Array(await res.arrayBuffer())
    if (!buf.length || buf.length > MAX_IMAGE_BYTES) return null
    let bin = ''
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000))
    return { type, base64: btoa(bin) }
  } catch {
    return null
  }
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

    let body: Record<string, unknown>
    try { body = await req.json() } catch { return json({ error: 'Solicitud no válida' }, 400, origin) }
    const storeId = body.store_id
    const code = typeof body.code === 'string' ? body.code.trim() : ''
    if (typeof storeId !== 'string' || !UUID_RE.test(storeId)) return json({ error: 'Establecimiento no válido' }, 400, origin)
    if (!CODE_RE.test(code)) return json({ found: false, reason: 'code' }, 200, origin)

    const { data: allowed, error: permError } = await admin.rpc('svc_user_has_permission', { p_user: userData.user.id, p_store: storeId, p_perm: 'products.manage' })
    if (permError) throw permError
    if (allowed !== true) return json({ error: 'No tiene permiso para registrar productos' }, 403, origin)

    // Todas las bases a la vez; se usa la primera de la lista que conozca el código.
    const results = await Promise.all(SOURCES.map((s) => lookup(s, code)))
    const hit = results.find((r) => r !== null) ?? null
    if (!hit) return json({ found: false }, 200, origin)
    const image = hit.imageUrl ? await downloadImage(hit.imageUrl) : null
    return json({ found: true, source: hit.source, name: hit.name, brand: hit.brand, quantity: hit.quantity, description: hit.description, image }, 200, origin)
  } catch {
    return json({ error: 'No se pudo buscar el producto. Intente de nuevo.' }, 500, origin)
  }
})

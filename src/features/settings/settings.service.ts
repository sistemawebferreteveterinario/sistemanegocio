import { getSupabase } from '@/lib/supabase'
import { AppError, unwrap } from '@/lib/errors'

export interface StoreInfo {
  id: string; name: string; legal_name: string | null; tax_id: string | null; address: string | null; phone: string | null
  email: string | null; logo_path: string | null; currency_code: string; currency_symbol: string; timezone: string
}
export interface BusinessSettings {
  allow_negative_stock: boolean; default_credit_limit: number; default_credit_days: number | null; max_discount_percent: number
  ticket_paper_width: '58mm' | '80mm' | 'letter'; ticket_header: string | null; ticket_footer: string | null; ticket_show_logo: boolean
  invoice_prefix: string; session_idle_minutes: number; require_open_cash_for_sales: boolean
  /** Parte del dueño: % de la ganancia que se aparta primero (solo lo ve el administrador). */
  owner_cut_percent: number
}

export async function fetchSettings(storeId: string): Promise<{ store: StoreInfo; settings: BusinessSettings; logoUrl: string | null }> {
  const supa = getSupabase()
  const [s, b] = await Promise.all([
    supa.from('stores').select('id, name, legal_name, tax_id, address, phone, email, logo_path, currency_code, currency_symbol, timezone').eq('id', storeId).single(),
    supa.from('business_settings').select('allow_negative_stock, default_credit_limit, default_credit_days, max_discount_percent, ticket_paper_width, ticket_header, ticket_footer, ticket_show_logo, invoice_prefix, session_idle_minutes, require_open_cash_for_sales, owner_cut_percent').eq('store_id', storeId).single(),
  ])
  const store = unwrap(s) as StoreInfo
  const raw = unwrap(b)
  const settings = { ...raw, default_credit_limit: Number(raw.default_credit_limit), max_discount_percent: Number(raw.max_discount_percent), owner_cut_percent: Number(raw.owner_cut_percent) } as BusinessSettings
  let logoUrl: string | null = null
  if (store.logo_path) {
    const signed = await supa.storage.from('store-assets').createSignedUrl(store.logo_path, 600)
    logoUrl = signed.data?.signedUrl ?? null
  }
  return { store, settings, logoUrl }
}

/** Actualiza sólo columnas permitidas; RLS exige settings.manage y la BD valida cada dato. */
export async function saveStore(storeId: string, patch: Partial<Pick<StoreInfo, 'name' | 'legal_name' | 'tax_id' | 'address' | 'phone' | 'email' | 'timezone' | 'logo_path'>>) {
  const { data, error } = await getSupabase().from('stores').update(patch).eq('id', storeId).select('id')
  if (error) throw error
  if (!data?.length) throw new AppError('No tiene permiso para modificar los datos del negocio.')
}

export async function saveSettings(storeId: string, patch: Partial<BusinessSettings>) {
  const { data, error } = await getSupabase().from('business_settings').update(patch).eq('store_id', storeId).select('store_id')
  if (error) throw error
  if (!data?.length) throw new AppError('No tiene permiso para modificar la configuración.')
}

const LOGO_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }
export const LOGO_MAX_BYTES = 2 * 1024 * 1024

/** Sube el logo a la carpeta privada de la tienda y lo asigna; borra el anterior. */
export async function uploadLogo(storeId: string, file: File, previousPath: string | null) {
  const ext = LOGO_TYPES[file.type]
  if (!ext) throw new AppError('Use una imagen PNG, JPG o WEBP.')
  if (file.size > LOGO_MAX_BYTES) throw new AppError('La imagen no debe superar 2 MB.')
  const supa = getSupabase()
  const path = `${storeId}/logo-${Date.now()}.${ext}`
  const up = await supa.storage.from('store-assets').upload(path, file, { contentType: file.type, upsert: false })
  if (up.error) throw up.error
  try {
    await saveStore(storeId, { logo_path: path })
  } catch (e) {
    await supa.storage.from('store-assets').remove([path])
    throw e
  }
  if (previousPath && previousPath !== path) await supa.storage.from('store-assets').remove([previousPath])
}

export async function removeLogo(storeId: string, path: string) {
  await saveStore(storeId, { logo_path: null })
  await getSupabase().storage.from('store-assets').remove([path])
}

/** Zonas horarias habituales en la región; la BD valida cualquier otra. */
export const TIMEZONES = [
  'America/Managua', 'America/Tegucigalpa', 'America/El_Salvador', 'America/Guatemala', 'America/Costa_Rica',
  'America/Panama', 'America/Mexico_City', 'America/Bogota', 'America/Lima', 'America/Santo_Domingo', 'America/New_York',
]

/** % de la ganancia que se aparta para el dueño (para el panel). */
export async function fetchOwnerCutPercent(storeId: string): Promise<number> {
  const row = unwrap(await getSupabase().from('business_settings').select('owner_cut_percent').eq('store_id', storeId).maybeSingle())
  // Nunca NaN: un valor no numérico haría que el panel se redibuje sin parar.
  const v = Number(row?.owner_cut_percent)
  return Number.isFinite(v) && v >= 0 && v <= 100 ? v : 0
}

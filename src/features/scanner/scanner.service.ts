import { getSupabase } from '@/lib/supabase'
import { unwrap } from '@/lib/errors'

export interface CodeMatch {
  productId: string
  /** Presentación a la que pertenece el código; null si es el código del producto (o su SKU). */
  presentationId: string | null
  matchedBy: 'presentation' | 'product' | 'sku'
  /** El producto o la presentación está desactivado: no se puede vender. */
  inactive: boolean
  productName: string
}

const CODE_RE = /^[A-Za-z0-9._-]{1,64}$/

/**
 * ¿A qué producto pertenece un código leído? Busca, en paralelo, en los
 * códigos de las presentaciones y en el código de barras / SKU de los
 * productos. Prioridad: presentación → código del producto → SKU.
 * La base de datos garantiza que un código de barras no se repite.
 */
export async function resolveCode(storeId: string, code: string): Promise<CodeMatch | null> {
  const c = code.trim()
  if (!CODE_RE.test(c)) return null
  const supa = getSupabase()
  const [units, products] = await Promise.all([
    supa.from('product_units').select('id, product_id, active, products(name, active)').eq('store_id', storeId).eq('barcode', c).limit(1),
    supa.from('products').select('id, name, barcode, sku, active').eq('store_id', storeId).is('deleted_at', null).or(`barcode.eq.${c},sku.eq.${c}`).limit(5),
  ])
  const u = unwrap(units)[0]
  if (u) {
    const p = u.products as { name: string; active: boolean } | null
    return { productId: u.product_id, presentationId: u.id, matchedBy: 'presentation', inactive: !u.active || !p?.active, productName: p?.name ?? '' }
  }
  const rows = unwrap(products)
  const byBarcode = rows.find((r) => r.barcode === c)
  const bySku = rows.find((r) => r.sku.toLowerCase() === c.toLowerCase())
  const hit = byBarcode ?? bySku
  if (!hit) return null
  return { productId: hit.id, presentationId: null, matchedBy: byBarcode ? 'product' : 'sku', inactive: !hit.active, productName: hit.name }
}

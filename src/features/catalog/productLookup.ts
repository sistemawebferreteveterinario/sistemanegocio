/**
 * Datos de un producto a partir de su código de barras, tomados de bases
 * públicas (Open Food Facts y sus bases hermanas) a través del servidor.
 * No se inventa nada: si ninguna base lo conoce, no se llena ningún campo.
 */
import { FunctionsHttpError } from '@supabase/supabase-js'
import { z } from 'zod'
import { getSupabase } from '@/lib/supabase'
import { AppError } from '@/lib/errors'

const responseSchema = z.union([
  z.object({ found: z.literal(false) }).passthrough(),
  z.object({
    found: z.literal(true),
    source: z.string().max(60),
    name: z.string().min(1).max(160),
    brand: z.string().max(100),
    quantity: z.string().max(60),
    description: z.string().max(400),
    image: z.object({ type: z.enum(['image/jpeg', 'image/png', 'image/webp']), base64: z.string().max(5_000_000) }).nullable(),
  }),
])

export interface OnlineProduct {
  source: string
  name: string
  brand: string
  quantity: string
  description: string
  image: File | null
}

/** Códigos que estas bases pueden conocer: EAN/UPC (8 a 14 números). */
export const isLookupCode = (code: string) => /^[0-9]{8,14}$/.test(code.trim())

/** Nombre sugerido: el del producto más su contenido («50 ml») si no lo trae ya. */
export function suggestedName(p: Pick<OnlineProduct, 'name' | 'quantity'>): string {
  const q = p.quantity.trim()
  const n = p.name.trim()
  return (q && !n.toLowerCase().includes(q.toLowerCase()) ? `${n} ${q}` : n).slice(0, 160)
}

/** Descripción sugerida: la de la base y la marca. */
export function suggestedDescription(p: Pick<OnlineProduct, 'brand' | 'description'>): string {
  return [p.description.trim(), p.brand.trim() ? `Marca: ${p.brand.trim()}` : ''].filter(Boolean).join(' · ').slice(0, 500)
}

export function base64ToFile(base64: string, type: string, name: string): File {
  const bin = atob(base64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new File([bytes], name, { type })
}

/** Busca el código en internet. null si ninguna base lo conoce. */
export async function fetchOnlineProduct(storeId: string, code: string): Promise<OnlineProduct | null> {
  const { data, error } = await getSupabase().functions.invoke('product-lookup', { body: { store_id: storeId, code: code.trim() } })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      let b: { error?: string } = {}
      try { b = await error.context.json() } catch { /* sin cuerpo */ }
      throw new AppError(b.error ?? 'No se pudo buscar el producto en internet.')
    }
    throw new AppError('No hay conexión para buscar el producto en internet.')
  }
  const r = responseSchema.safeParse(data)
  if (!r.success) throw new AppError('Respuesta no válida al buscar el producto.')
  if (!r.data.found) return null
  const d = r.data
  let image: File | null = null
  if (d.image) {
    try { image = base64ToFile(d.image.base64, d.image.type, `producto-${code.trim()}.${d.image.type.split('/')[1]}`) } catch { image = null }
  }
  return { source: d.source, name: d.name, brand: d.brand, quantity: d.quantity, description: d.description, image }
}

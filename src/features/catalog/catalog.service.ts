import { z } from 'zod'
import { getSupabase } from '@/lib/supabase'
import { compressImage, ImageError, thumbPathOf } from '@/lib/imageCompress'
import { AppError, unwrap } from '@/lib/errors'
import type { Json } from '@/types/database'

// ---------------------------------------------------------------------
// Unidades
// ---------------------------------------------------------------------
export async function fetchUnits(storeId: string) {
  return unwrap(
    await getSupabase()
      .from('units')
      .select('id, code, name, symbol, allows_fraction, ref_unit_id, ref_factor, is_system, active, sort_order')
      .eq('store_id', storeId)
      .order('sort_order')
      .order('name'),
  )
}
export type UnitRow = Awaited<ReturnType<typeof fetchUnits>>[number]

export interface UnitInput {
  name: string
  symbol: string
  allows_fraction: boolean
  ref_unit_id: string | null
  ref_factor: number | null
  active: boolean
}

/** Código interno a partir del nombre: "Media libra" → "media_libra". */
export function unitCodeFromName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  const withLetter = /^[a-z]/.test(base) ? base : `u_${base}`
  return withLetter.slice(0, 20).replace(/_+$/, '') || 'unidad'
}

export async function createUnit(storeId: string, input: UnitInput): Promise<void> {
  const { error } = await getSupabase()
    .from('units')
    .insert({ store_id: storeId, code: unitCodeFromName(input.name), ...input })
  if (error) throw error
}

export async function updateUnit(id: string, input: UnitInput): Promise<void> {
  const { data, error } = await getSupabase().from('units').update(input).eq('id', id).select('id')
  if (error) throw error
  if (!data?.length) throw new AppError('No se pudo actualizar la unidad (las unidades del sistema no se modifican).')
}

// ---------------------------------------------------------------------
// Categorías
// ---------------------------------------------------------------------
export async function fetchCategories(storeId: string) {
  return unwrap(
    await getSupabase()
      .from('categories')
      .select('id, parent_id, name, description, active, sort_order')
      .eq('store_id', storeId)
      .order('sort_order')
      .order('name'),
  )
}
export type CategoryRow = Awaited<ReturnType<typeof fetchCategories>>[number]

export interface CategoryInput {
  parent_id: string | null
  name: string
  description: string | null
  active: boolean
}

export async function createCategory(storeId: string, input: CategoryInput): Promise<void> {
  const { error } = await getSupabase().from('categories').insert({ store_id: storeId, ...input })
  if (error) throw error
}

export async function updateCategory(id: string, input: CategoryInput): Promise<void> {
  const { data, error } = await getSupabase().from('categories').update(input).eq('id', id).select('id')
  if (error) throw error
  if (!data?.length) throw new AppError('No tiene permiso para modificar la categoría.')
}

/** Lista plana ordenada: categoría seguida de sus subcategorías (para selects). */
export function flattenCategories(rows: CategoryRow[]): Array<CategoryRow & { depth: 0 | 1; label: string }> {
  const parents = rows.filter((c) => !c.parent_id)
  const out: Array<CategoryRow & { depth: 0 | 1; label: string }> = []
  for (const p of parents) {
    out.push({ ...p, depth: 0, label: p.name })
    for (const c of rows.filter((x) => x.parent_id === p.id)) out.push({ ...c, depth: 1, label: `${p.name} › ${c.name}` })
  }
  return out
}

// ---------------------------------------------------------------------
// Proveedores (solo lectura en esta fase; su gestión llega en la Fase 5)
// ---------------------------------------------------------------------
export async function fetchSupplierOptions(storeId: string) {
  return unwrap(
    await getSupabase().from('suppliers').select('id, name').eq('store_id', storeId).eq('active', true).order('name'),
  )
}

// ---------------------------------------------------------------------
// Productos
// ---------------------------------------------------------------------
export interface ProductFilters {
  search: string
  categoryId: string
  status: 'active' | 'inactive' | 'all'
  lowOnly: boolean
  trackOnly?: boolean
  page: number
  pageSize: number
}

/** Quita caracteres con significado en los filtros de PostgREST. */
export function sanitizeSearch(q: string): string {
  return q.replace(/[,()*%\\:"'.]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
}

export async function fetchProducts(storeId: string, f: ProductFilters, categoryIds: string[] | null) {
  let query = getSupabase()
    .from('v_product_list')
    .select('*', { count: 'exact' })
    .eq('store_id', storeId)
  const q = sanitizeSearch(f.search)
  if (q) query = query.or(`name.ilike.*${q}*,sku.ilike.*${q}*,barcode.eq.${q}`)
  if (categoryIds) query = query.in('category_id', categoryIds)
  if (f.status !== 'all') query = query.eq('active', f.status === 'active')
  if (f.lowOnly) query = query.eq('is_low', true)
  if (f.trackOnly) query = query.eq('track_inventory', true)
  const from = f.page * f.pageSize
  const { data, error, count } = await query.order('name').range(from, from + f.pageSize - 1)
  if (error) throw error
  return { rows: data ?? [], total: count ?? 0 }
}
export type ProductListRow = Awaited<ReturnType<typeof fetchProducts>>['rows'][number]

/** Todos los productos con los filtros dados (para exportar), en tandas de 1000. */
export async function fetchAllProducts(storeId: string, f: Omit<ProductFilters, 'page' | 'pageSize'>, categoryIds: string[] | null) {
  const size = 1000
  const all: ProductListRow[] = []
  for (let page = 0; page < 100; page++) {
    const { rows, total } = await fetchProducts(storeId, { ...f, page, pageSize: size }, categoryIds)
    all.push(...rows)
    if (rows.length < size || all.length >= total) break
  }
  return all
}

export async function fetchProduct(storeId: string, id: string) {
  const res = await getSupabase().from('v_product_list').select('*').eq('store_id', storeId).eq('id', id).maybeSingle()
  if (res.error) throw res.error
  if (!res.data) throw new AppError('Producto no encontrado.')
  return res.data
}

export async function fetchPresentations(productId: string) {
  return unwrap(
    await getSupabase()
      .from('product_units')
      .select('id, unit_id, name, factor, price, allows_fraction, is_base, barcode, active, sort_order')
      .eq('product_id', productId)
      .is('deleted_at', null)
      .order('is_base', { ascending: false })
      .order('sort_order'),
  )
}
export type PresentationRow = Awaited<ReturnType<typeof fetchPresentations>>[number]

export async function fetchPriceHistory(productId: string) {
  const units = await fetchPresentations(productId)
  const ids = units.map((u) => u.id)
  if (ids.length === 0) return []
  const rows = unwrap(
    await getSupabase()
      .from('product_prices')
      .select('id, product_unit_id, price, previous_price, changed_by, created_at')
      .in('product_unit_id', ids)
      .order('created_at', { ascending: false })
      .limit(30),
  )
  const names = new Map(units.map((u) => [u.id, u.name]))
  return rows.map((r) => ({ ...r, presentation: names.get(r.product_unit_id) ?? '—' }))
}

export interface NewPresentation {
  unit_id: string
  name: string
  factor: number | null
  price: number
  allows_fraction: boolean
  barcode: string | null
}

export interface ProductInput {
  sku: string
  barcode: string
  name: string
  description: string
  category_id: string
  supplier_id: string
  base_unit_id: string
  min_stock: number
  track_inventory: boolean
  active: boolean
}

export interface CreateProductInput extends ProductInput {
  base_price: number
  base_allows_fraction: boolean
  presentations: NewPresentation[]
  initial_qty: number | null
  initial_cost: number | null
  client_op_id: string
}

export async function createProduct(storeId: string, input: CreateProductInput): Promise<string> {
  const product = {
    sku: input.sku,
    barcode: input.barcode,
    name: input.name,
    description: input.description,
    category_id: input.category_id,
    supplier_id: input.supplier_id,
    base_unit_id: input.base_unit_id,
    min_stock: input.min_stock,
    track_inventory: input.track_inventory,
    base_price: input.base_price,
    base_allows_fraction: input.base_allows_fraction,
  } satisfies Record<string, Json>
  const { data, error } = await getSupabase().rpc('create_product', {
    p_store_id: storeId,
    p_product: product,
    p_presentations: input.presentations as unknown as Json,
    // La RPC acepta NULL (los tipos generados no expresan parámetros NULL).
    p_initial_qty: input.initial_qty as number,
    p_initial_cost: input.initial_cost as number,
    p_client_op_id: input.client_op_id,
  })
  if (error) throw error
  return data
}

export async function updateProduct(id: string, input: ProductInput): Promise<void> {
  const { data, error } = await getSupabase()
    .from('products')
    .update({
      sku: input.sku.trim(),
      barcode: input.barcode.trim() || null,
      name: input.name.trim(),
      description: input.description.trim() || null,
      category_id: input.category_id || null,
      supplier_id: input.supplier_id || null,
      base_unit_id: input.base_unit_id,
      min_stock: input.min_stock,
      track_inventory: input.track_inventory,
      active: input.active,
    })
    .eq('id', id)
    .select('id')
  if (error) throw error
  if (!data?.length) throw new AppError('No tiene permiso para modificar el producto.')
}

export async function setProductActive(id: string, active: boolean): Promise<void> {
  const { data, error } = await getSupabase().from('products').update({ active }).eq('id', id).select('id')
  if (error) throw error
  if (!data?.length) throw new AppError('No tiene permiso para modificar el producto.')
}

/** Elimina el producto (queda en ventas y kardex; su existencia pasa a 0). */
export async function deleteProduct(storeId: string, productId: string, reason: string): Promise<void> {
  const { error } = await getSupabase().rpc('delete_product', { p_store_id: storeId, p_product_id: productId, p_reason: reason.trim() })
  if (error) throw error
}

/** Elimina una presentación que no sea la base. */
export async function deleteProductUnit(storeId: string, productUnitId: string): Promise<void> {
  const { error } = await getSupabase().rpc('delete_product_unit', { p_store_id: storeId, p_product_unit_id: productUnitId })
  if (error) throw error
}

/** Cambia la unidad base y si admite decimales; la cantidad en existencia no cambia. */
export async function changeProductBaseUnit(storeId: string, productId: string, unitId: string, allowsFraction: boolean): Promise<void> {
  const { error } = await getSupabase().rpc('change_product_base_unit', {
    p_store_id: storeId, p_product_id: productId, p_unit_id: unitId, p_allows_fraction: allowsFraction,
  })
  if (error) throw error
}

/** Cambia solo el código de barras / QR del producto (vacío = sin código). */
export async function setProductBarcode(productId: string, barcode: string): Promise<void> {
  const code = barcode.trim() || null
  const { data, error } = await getSupabase().from('products').update({ barcode: code }).eq('id', productId).select('id')
  if (error) {
    if (error.code === '23505') throw new AppError(`El código ${code} ya lo tiene otro producto.`)
    throw error
  }
  if (!data?.length) throw new AppError('No tiene permiso para modificar el producto.')
}

/** Cambia solo el precio de una presentación (queda en el historial de precios). */
export async function setPresentationPrice(productUnitId: string, price: number): Promise<void> {
  const { data, error } = await getSupabase().from('product_units').update({ price }).eq('id', productUnitId).select('id')
  if (error) throw error
  if (!data?.length) throw new AppError('No tiene permiso para cambiar precios.')
}

export async function addPresentation(storeId: string, productId: string, p: NewPresentation & { factor: number }): Promise<void> {
  const { error } = await getSupabase().from('product_units').insert({
    store_id: storeId,
    product_id: productId,
    unit_id: p.unit_id,
    name: p.name.trim(),
    factor: p.factor,
    price: p.price,
    allows_fraction: p.allows_fraction,
    barcode: p.barcode?.trim() || null,
  })
  if (error) throw error
}

export interface PresentationUpdate {
  name: string
  price: number
  allows_fraction: boolean
  barcode: string | null
  active: boolean
}

export async function updatePresentation(id: string, p: PresentationUpdate): Promise<void> {
  const { data, error } = await getSupabase()
    .from('product_units')
    .update({ ...p, name: p.name.trim(), barcode: p.barcode?.trim() || null })
    .eq('id', id)
    .select('id')
  if (error) throw error
  if (!data?.length) throw new AppError('No tiene permiso para modificar precios o presentaciones.')
}

// ---------------------------------------------------------------------
// Imágenes (bucket privado product-images, ruta {store_id}/{product_id}/…)
// ---------------------------------------------------------------------
export interface ImageUploadResult { bytes: number; originalBytes: number }

/**
 * Comprime la foto en el navegador y la sube (principal + miniatura).
 * Si guardar la ruta en el producto falla, se borran los archivos subidos.
 */
export async function uploadProductImage(storeId: string, productId: string, file: File, previous: string | null): Promise<ImageUploadResult> {
  let img
  try {
    img = await compressImage(file)
  } catch (e) {
    throw new AppError(e instanceof ImageError ? e.message : 'No se pudo preparar la imagen.')
  }
  const path = `${storeId}/${productId}/${crypto.randomUUID()}.${img.ext}`
  const thumb = thumbPathOf(path)
  const storage = getSupabase().storage.from('product-images')
  const opts = { contentType: img.type, upsert: false, cacheControl: '31536000' }
  const [a, b] = await Promise.all([storage.upload(path, img.main, opts), storage.upload(thumb, img.thumb, opts)])
  if (a.error || b.error) {
    await storage.remove([path, thumb])
    throw new AppError('No fue posible subir la imagen. Verifique su internet e intente de nuevo.')
  }
  const { data, error } = await getSupabase().from('products').update({ image_path: path }).eq('id', productId).select('id')
  if (error || !data?.length) {
    await storage.remove([path, thumb])
    throw error ?? new AppError('No tiene permiso para modificar el producto.')
  }
  if (previous) await storage.remove([previous, thumbPathOf(previous)])
  return { bytes: img.main.size + img.thumb.size, originalBytes: file.size }
}

/** Quita la imagen del producto y borra sus archivos. */
export async function removeProductImage(productId: string, path: string): Promise<void> {
  const { data, error } = await getSupabase().from('products').update({ image_path: null }).eq('id', productId).select('id')
  if (error || !data?.length) throw error ?? new AppError('No tiene permiso para modificar el producto.')
  await getSupabase().storage.from('product-images').remove([path, thumbPathOf(path)])
}

export async function productImageUrl(path: string): Promise<string> {
  const { data, error } = await getSupabase().storage.from('product-images').createSignedUrl(path, 3600)
  if (error) throw new AppError('No fue posible cargar la imagen.')
  return data.signedUrl
}

/** Enlaces de las miniaturas de varios productos en una sola consulta. */
export async function productThumbUrls(paths: string[]): Promise<Record<string, string>> {
  if (paths.length === 0) return {}
  const { data, error } = await getSupabase().storage.from('product-images').createSignedUrls(paths.map(thumbPathOf), 3600)
  if (error) throw new AppError('No fue posible cargar las imágenes.')
  const out: Record<string, string> = {}
  data.forEach((d, i) => { if (d.signedUrl && !d.error) out[paths[i]!] = d.signedUrl })
  return out
}

// ---------------------------------------------------------------------
// Inventario
// ---------------------------------------------------------------------
export type AdjustMode = 'in' | 'out' | 'set'

export interface AdjustInput {
  productId: string
  mode: AdjustMode
  quantity: number
  reason: string
  productUnitId: string | null
  unitCost: number | null
  clientOpId: string
}

/** Corregir a mano el costo por unidad base («Lo compró a»); queda en la auditoría. */
export async function setProductCost(storeId: string, productId: string, cost: number, reason: string): Promise<void> {
  const { error } = await getSupabase().rpc('set_product_cost', { p_store_id: storeId, p_product_id: productId, p_cost: cost, p_reason: reason.trim() || undefined })
  if (error) throw error
}

export async function adjustInventory(storeId: string, a: AdjustInput): Promise<number | null> {
  const { data, error } = await getSupabase().rpc('adjust_inventory', {
    p_store_id: storeId,
    p_product_id: a.productId,
    p_mode: a.mode,
    p_quantity: a.quantity,
    p_reason: a.reason.trim(),
    p_product_unit_id: a.productUnitId as string,
    p_unit_cost: a.unitCost as number,
    p_client_op_id: a.clientOpId,
  })
  if (error) throw error
  return data
}

const num = z.coerce.number()
const kardexRowSchema = z.object({
  id: z.number(),
  created_at: z.string(),
  product_id: z.string(),
  product_name: z.string(),
  sku: z.string(),
  movement_type: z.string(),
  quantity: num,
  balance_before: num,
  balance_after: num,
  unit_symbol: z.string(),
  presentation_name: z.string().nullable(),
  unit_quantity: num.nullable(),
  unit_cost: num.nullable(),
  avg_cost_after: num.nullable(),
  reason: z.string().nullable(),
  reference_type: z.string().nullable(),
  reference_id: z.string().nullable(),
  created_by_name: z.string().nullable(),
})
const kardexSchema = z.object({ total: z.number(), cost_visible: z.boolean(), rows: z.array(kardexRowSchema) })
export type KardexRow = z.infer<typeof kardexRowSchema>
export type KardexPage = z.infer<typeof kardexSchema>

export interface KardexFilters {
  productId: string | null
  type: string
  from: string
  to: string
  page: number
  pageSize: number
}

/** Convierte una fecha local (YYYY-MM-DD) en el inicio del día en UTC, según la zona horaria de la tienda. */
export function dayStartIso(date: string, timeZone: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const utcGuess = Date.UTC(y, m - 1, d, 0, 0, 0)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcGuess))
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  const asLocal = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
  return new Date(utcGuess - (asLocal - utcGuess)).toISOString()
}

export function nextDay(date: string): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

export async function fetchKardex(storeId: string, f: KardexFilters, timeZone: string): Promise<KardexPage> {
  const { data, error } = await getSupabase().rpc('get_inventory_movements', {
    p_store_id: storeId,
    p_product_id: (f.productId ?? null) as string,
    p_type: (f.type || null) as string,
    p_from: (f.from ? dayStartIso(f.from, timeZone) : null) as string,
    p_to: (f.to ? dayStartIso(nextDay(f.to), timeZone) : null) as string,
    p_limit: f.pageSize,
    p_offset: f.page * f.pageSize,
  })
  if (error) throw error
  const parsed = kardexSchema.safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta del kardex con formato inesperado.')
  return parsed.data
}

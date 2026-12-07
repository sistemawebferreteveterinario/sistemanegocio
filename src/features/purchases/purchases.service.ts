import { z } from 'zod'
import { getSupabase } from '@/lib/supabase'
import { AppError, unwrap } from '@/lib/errors'
import type { Json } from '@/types/database'
import { sanitizeSearch } from '@/features/catalog/catalog.service'

// ---------------------------------------------------------------------
// Proveedores
// ---------------------------------------------------------------------
const SUPPLIER_COLUMNS = 'id, name, tax_id, contact_name, phone, email, address, notes, active, created_at'

export async function fetchSuppliers(storeId: string, search: string, status: 'active' | 'inactive' | 'all') {
  let q = getSupabase().from('suppliers').select(SUPPLIER_COLUMNS).eq('store_id', storeId)
  if (status !== 'all') q = q.eq('active', status === 'active')
  const s = sanitizeSearch(search)
  if (s) q = q.or(`name.ilike.*${s}*,tax_id.ilike.*${s}*,contact_name.ilike.*${s}*,phone.ilike.*${s}*`)
  return unwrap(await q.order('name').limit(500))
}
export type Supplier = Awaited<ReturnType<typeof fetchSuppliers>>[number]

export interface SupplierInput { name: string; tax_id: string; contact_name: string; phone: string; email: string; address: string; notes: string; active: boolean }

export async function saveSupplier(storeId: string, id: string | null, s: SupplierInput): Promise<string> {
  const row = {
    name: s.name.trim(),
    tax_id: s.tax_id.trim() || null,
    contact_name: s.contact_name.trim() || null,
    phone: s.phone.trim() || null,
    email: s.email.trim() || null,
    address: s.address.trim() || null,
    notes: s.notes.trim() || null,
    active: s.active,
  }
  const supa = getSupabase()
  if (id) {
    const r = unwrap(await supa.from('suppliers').update(row).eq('id', id).select('id').maybeSingle())
    if (!r) throw new AppError('No tiene permiso para modificar este proveedor.')
    return r.id
  }
  return unwrap(await supa.from('suppliers').insert({ store_id: storeId, ...row }).select('id').single()).id
}

// ---------------------------------------------------------------------
// Productos para comprar (con presentaciones y costo promedio si es visible)
// ---------------------------------------------------------------------
export interface PurchaseProduct {
  id: string
  name: string
  sku: string
  baseSymbol: string
  stock: number
  avgCost: number | null
  presentations: Array<{ id: string; name: string; factor: number; allowsFraction: boolean; isBase: boolean }>
}

export async function searchPurchaseProducts(storeId: string, search: string, productId?: string): Promise<PurchaseProduct[]> {
  let q = getSupabase().from('v_product_list').select('id, name, sku, barcode, base_unit_symbol, quantity, avg_cost')
    .eq('store_id', storeId).eq('active', true).eq('track_inventory', true)
  const s = sanitizeSearch(search)
  if (productId) q = q.eq('id', productId)
  else if (s) q = q.or(`name.ilike.*${s}*,sku.ilike.*${s}*,barcode.eq.${s}`)
  const rows = unwrap(await q.order('name').limit(20))
  const ids = rows.map((r) => r.id).filter((x): x is string => !!x)
  if (ids.length === 0) return []
  const units = unwrap(await getSupabase().from('product_units').select('id, product_id, name, factor, allows_fraction, is_base, sort_order')
    .in('product_id', ids).eq('active', true).order('is_base', { ascending: false }).order('sort_order'))
  return rows.filter((r) => r.id).map((r) => ({
    id: r.id as string,
    name: r.name ?? '',
    sku: r.sku ?? '',
    baseSymbol: r.base_unit_symbol ?? '',
    stock: Number(r.quantity ?? 0),
    avgCost: r.avg_cost === null || r.avg_cost === undefined ? null : Number(r.avg_cost),
    presentations: units.filter((u) => u.product_id === r.id)
      .map((u) => ({ id: u.id, name: u.name, factor: Number(u.factor), allowsFraction: u.allows_fraction, isBase: u.is_base })),
  })).filter((p) => p.presentations.length > 0)
}

// ---------------------------------------------------------------------
// Compras
// ---------------------------------------------------------------------
const PURCHASE_COLUMNS = 'id, purchase_number, supplier_id, document_number, purchase_date, status, total, notes, paid_from_cash, created_by, created_at, voided_by, voided_at, void_reason'

export interface PurchaseFilters { search: string; supplierId: string; status: 'all' | 'confirmed' | 'voided'; from: string; to: string; page: number; pageSize: number }

async function nameMaps(supplierIds: string[], userIds: string[]) {
  const supa = getSupabase()
  const [s, u] = await Promise.all([
    supplierIds.length ? supa.from('suppliers').select('id, name').in('id', supplierIds) : Promise.resolve({ data: [], error: null }),
    userIds.length ? supa.from('profiles').select('id, full_name, email').in('id', userIds) : Promise.resolve({ data: [], error: null }),
  ])
  return {
    supplier: new Map(unwrap(s).map((x) => [x.id, x.name])),
    user: new Map(unwrap(u).map((x) => [x.id, x.full_name || x.email || ''])),
  }
}

export async function fetchPurchases(storeId: string, f: PurchaseFilters) {
  let q = getSupabase().from('purchases').select(PURCHASE_COLUMNS, { count: 'exact' }).eq('store_id', storeId)
  if (f.status !== 'all') q = q.eq('status', f.status)
  if (f.supplierId) q = q.eq('supplier_id', f.supplierId)
  if (f.from) q = q.gte('purchase_date', f.from)
  if (f.to) q = q.lte('purchase_date', f.to)
  const s = sanitizeSearch(f.search)
  if (s) q = q.ilike('document_number', `%${s}%`)
  const res = await q.order('purchase_date', { ascending: false }).order('purchase_number', { ascending: false })
    .range(f.page * f.pageSize, f.page * f.pageSize + f.pageSize - 1)
  const rows = unwrap(res)
  const names = await nameMaps([...new Set(rows.map((r) => r.supplier_id).filter((x): x is string => !!x))], [...new Set(rows.map((r) => r.created_by))])
  return {
    total: res.count ?? 0,
    rows: rows.map((r) => ({ ...r, supplier_name: r.supplier_id ? names.supplier.get(r.supplier_id) ?? '' : null, user_name: names.user.get(r.created_by) ?? '' })),
  }
}

export async function fetchPurchase(id: string) {
  const supa = getSupabase()
  const p = unwrap(await supa.from('purchases').select(`store_id, ${PURCHASE_COLUMNS}`).eq('id', id).maybeSingle())
  if (!p) throw new AppError('Compra no encontrada o sin permiso para verla.')
  const [items, names] = await Promise.all([
    supa.from('purchase_items').select('id, line_no, product_id, product_name, unit_name, quantity, unit_factor, base_quantity, unit_cost, line_total').eq('purchase_id', id).order('line_no'),
    nameMaps(p.supplier_id ? [p.supplier_id] : [], [p.created_by, ...(p.voided_by ? [p.voided_by] : [])]),
  ])
  return {
    ...p,
    supplier_name: p.supplier_id ? names.supplier.get(p.supplier_id) ?? '' : null,
    user_name: names.user.get(p.created_by) ?? '',
    voided_by_name: p.voided_by ? names.user.get(p.voided_by) ?? '' : null,
    items: unwrap(items),
  }
}

export interface PurchaseLine { key: string; productId: string; productName: string; baseSymbol: string; presentations: PurchaseProduct['presentations']; presentationId: string; quantity: string; unitCost: string
  /** «unit»: se escribe el costo unitario; «total»: se escribe el total de la factura y se calcula el costo. */
  mode?: 'unit' | 'total'; invoiceTotal?: string }
export interface CreatePurchaseInput {
  clientOpId: string
  supplierId: string | null
  documentNumber: string
  purchaseDate: string
  notes: string
  paidFromCash: boolean
  items: Array<{ product_unit_id: string; quantity: number; unit_cost: number }>
}

const resultSchema = z.object({ purchase_id: z.string(), purchase_number: z.coerce.number(), total: z.coerce.number(), existing: z.boolean() })
export type PurchaseResult = z.infer<typeof resultSchema>

export async function createPurchase(storeId: string, p: CreatePurchaseInput): Promise<PurchaseResult> {
  const { data, error } = await getSupabase().rpc('create_purchase', {
    p_store_id: storeId,
    p_client_op_id: p.clientOpId,
    p_items: p.items as unknown as Json,
    // La RPC acepta NULL en los opcionales.
    p_supplier_id: p.supplierId as string,
    p_document_number: p.documentNumber,
    p_purchase_date: (p.purchaseDate || null) as string,
    p_notes: p.notes,
    p_paid_from_cash: p.paidFromCash,
  })
  if (error) throw error
  const parsed = resultSchema.safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta de compra con formato inesperado.')
  return parsed.data
}

export async function voidPurchase(storeId: string, id: string, reason: string): Promise<void> {
  const { error } = await getSupabase().rpc('void_purchase', { p_store_id: storeId, p_purchase_id: id, p_reason: reason })
  if (error) throw error
}

export const purchaseCode = (n: number) => `C-${String(n).padStart(6, '0')}`


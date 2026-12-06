import { z } from 'zod'
import { getSupabase } from '@/lib/supabase'
import { AppError, unwrap } from '@/lib/errors'
import type { Json } from '@/types/database'
import { sanitizeSearch } from '@/features/catalog/catalog.service'
import type { CartLine, PaymentInput, PresentationOption } from './cart'

// ---------------------------------------------------------------------
// Configuración del negocio relevante para vender
// ---------------------------------------------------------------------
export async function fetchSalesSettings(storeId: string) {
  const res = await getSupabase()
    .from('business_settings')
    .select('allow_negative_stock, max_discount_percent, require_open_cash_for_sales, default_credit_days, ticket_paper_width, ticket_header, ticket_footer, ticket_show_logo, invoice_prefix')
    .eq('store_id', storeId)
    .maybeSingle()
  if (res.error) throw res.error
  if (!res.data) throw new AppError('No se encontró la configuración del establecimiento.')
  return res.data
}
export type SalesSettings = Awaited<ReturnType<typeof fetchSalesSettings>>

// ---------------------------------------------------------------------
// Productos para vender
// ---------------------------------------------------------------------
export interface PosProduct {
  id: string
  name: string
  sku: string
  barcode: string | null
  baseSymbol: string
  trackInventory: boolean
  stock: number
  categoryName: string | null
  presentations: PresentationOption[]
}

async function withPresentations(rows: Array<{ id: string | null; name: string | null; sku: string | null; barcode: string | null; base_unit_symbol: string | null; track_inventory: boolean | null; quantity: number | null; category_name: string | null }>): Promise<PosProduct[]> {
  const ids = rows.map((r) => r.id).filter((x): x is string => !!x)
  if (ids.length === 0) return []
  const units = unwrap(
    await getSupabase()
      .from('product_units')
      .select('id, product_id, name, factor, price, allows_fraction, is_base, sort_order')
      .in('product_id', ids)
      .eq('active', true)
      .order('is_base', { ascending: false })
      .order('sort_order'),
  )
  return rows
    .filter((r) => r.id)
    .map((r) => ({
      id: r.id as string,
      name: r.name ?? '',
      sku: r.sku ?? '',
      barcode: r.barcode,
      baseSymbol: r.base_unit_symbol ?? '',
      trackInventory: r.track_inventory ?? true,
      stock: Number(r.quantity ?? 0),
      categoryName: r.category_name,
      presentations: units
        .filter((u) => u.product_id === r.id)
        .map((u) => ({ id: u.id, name: u.name, factor: Number(u.factor), price: Number(u.price), allowsFraction: u.allows_fraction, isBase: u.is_base })),
    }))
    .filter((p) => p.presentations.length > 0)
}

const LIST_COLUMNS = 'id, name, sku, barcode, base_unit_symbol, track_inventory, quantity, category_name'

export async function searchPosProducts(storeId: string, search: string): Promise<PosProduct[]> {
  let q = getSupabase().from('v_product_list').select(LIST_COLUMNS).eq('store_id', storeId).eq('active', true)
  const s = sanitizeSearch(search)
  if (s) q = q.or(`name.ilike.*${s}*,sku.ilike.*${s}*,barcode.eq.${s}`)
  const rows = unwrap(await q.order('name').limit(30))
  return withPresentations(rows)
}

/** Búsqueda exacta por código de barras (producto o presentación) o SKU, para lectores de código. */
export async function findByCode(storeId: string, code: string): Promise<{ product: PosProduct; presentationId: string } | null> {
  const c = code.trim()
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(c)) return null
  const pu = unwrap(await getSupabase().from('product_units').select('id, product_id').eq('store_id', storeId).eq('barcode', c).eq('active', true).limit(1))
  const viaUnit = pu[0]
  const rows = unwrap(
    viaUnit
      ? await getSupabase().from('v_product_list').select(LIST_COLUMNS).eq('id', viaUnit.product_id).eq('active', true)
      : await getSupabase().from('v_product_list').select(LIST_COLUMNS).eq('store_id', storeId).eq('active', true).or(`barcode.eq.${c},sku.eq.${c}`).limit(1),
  )
  const [product] = await withPresentations(rows)
  if (!product) return null
  const presentationId = viaUnit?.id ?? product.presentations.find((p) => p.isBase)?.id ?? product.presentations[0]?.id
  return presentationId ? { product, presentationId } : null
}

// ---------------------------------------------------------------------
// Clientes
// ---------------------------------------------------------------------
export interface PosCustomer {
  id: string
  full_name: string
  phone: string | null
  id_number: string | null
  credit_limit: number
  credit_days: number | null
  credit_blocked: boolean
  balance: number
}

export async function searchCustomers(storeId: string, search: string): Promise<PosCustomer[]> {
  let q = getSupabase()
    .from('customers')
    .select('id, full_name, phone, id_number, credit_limit, credit_days, credit_blocked')
    .eq('store_id', storeId)
    .eq('active', true)
  const s = sanitizeSearch(search)
  if (s) q = q.or(`full_name.ilike.*${s}*,phone.ilike.*${s}*,id_number.ilike.*${s}*`)
  const rows = unwrap(await q.order('full_name').limit(15))
  const balances = await fetchBalances(rows.map((r) => r.id))
  return rows.map((r) => ({ ...r, credit_limit: Number(r.credit_limit), balance: balances.get(r.id) ?? 0 }))
}

async function fetchBalances(ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map()
  const rows = unwrap(await getSupabase().from('customer_accounts').select('customer_id, balance').in('customer_id', ids))
  return new Map(rows.map((r) => [r.customer_id, Number(r.balance)]))
}

export interface NewCustomerInput { full_name: string; phone: string; id_number: string; credit_limit: number; credit_days: number | null }

export async function createCustomer(storeId: string, c: NewCustomerInput): Promise<PosCustomer> {
  const row = unwrap(
    await getSupabase()
      .from('customers')
      .insert({
        store_id: storeId,
        full_name: c.full_name.trim(),
        phone: c.phone.trim() || null,
        id_number: c.id_number.trim() || null,
        credit_limit: c.credit_limit,
        credit_days: c.credit_days,
      })
      .select('id, full_name, phone, id_number, credit_limit, credit_days, credit_blocked')
      .single(),
  )
  return { ...row, credit_limit: Number(row.credit_limit), balance: 0 }
}

// ---------------------------------------------------------------------
// Caja
// ---------------------------------------------------------------------
const num = z.coerce.number()
export const cashSummarySchema = z.object({
  session_id: z.string(),
  register_id: z.string(),
  register_name: z.string(),
  opened_at: z.string(),
  opening_amount: num,
  cash_sales: num,
  cash_payments: num,
  income: num,
  expense: num,
  refunds: num,
  expected_amount: num,
  sales_count: num,
  card_total: num,
  transfer_total: num,
  credit_total: num,
  counted_amount: num.optional(),
  difference: num.optional(),
})
export type CashSummary = z.infer<typeof cashSummarySchema>

export async function fetchMyCashSession(storeId: string): Promise<CashSummary | null> {
  const { data, error } = await getSupabase().rpc('get_my_cash_session', { p_store_id: storeId })
  if (error) throw error
  if (data === null) return null
  const parsed = cashSummarySchema.safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta de caja con formato inesperado.')
  return parsed.data
}

export async function fetchRegisters(storeId: string) {
  return unwrap(await getSupabase().from('cash_registers').select('id, name').eq('store_id', storeId).eq('active', true).order('name'))
}

export async function openCashSession(storeId: string, registerId: string, amount: number, notes: string): Promise<void> {
  const { error } = await getSupabase().rpc('open_cash_session', { p_store_id: storeId, p_register_id: registerId, p_opening_amount: amount, p_notes: notes })
  if (error) throw error
}

export async function closeCashSession(sessionId: string, counted: number, notes: string): Promise<CashSummary> {
  const { data, error } = await getSupabase().rpc('close_cash_session', { p_session_id: sessionId, p_counted_amount: counted, p_notes: notes })
  if (error) throw error
  const parsed = cashSummarySchema.safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta de cierre con formato inesperado.')
  return parsed.data
}

// ---------------------------------------------------------------------
// Venta
// ---------------------------------------------------------------------
export interface CreateSaleInput {
  clientOpId: string
  lines: CartLine[]
  payments: PaymentInput[]
  customerId: string | null
  globalDiscount: number
  cashReceived: number | null
  dueDate: string | null
  notes: string
  creditOverride: boolean
}

const saleResultSchema = z.object({ sale_id: z.string(), invoice_code: z.string(), total: num, change_amount: num, existing: z.boolean() })
export type SaleResult = z.infer<typeof saleResultSchema>

export async function createSale(storeId: string, s: CreateSaleInput): Promise<SaleResult> {
  const items = s.lines.map((l) => ({ product_unit_id: l.presentationId, quantity: l.quantity, discount_amount: l.discount }))
  const payments = s.payments.filter((p) => p.amount > 0).map((p) => ({ method: p.method, amount: p.amount, reference: p.reference ?? null, bank_account_id: p.bank_account_id ?? null }))
  const { data, error } = await getSupabase().rpc('create_sale', {
    p_store_id: storeId,
    p_client_op_id: s.clientOpId,
    p_items: items as unknown as Json,
    p_payments: payments as unknown as Json,
    // La RPC acepta NULL en los opcionales (los tipos generados no lo expresan).
    p_customer_id: s.customerId as string,
    p_global_discount: s.globalDiscount,
    p_cash_received: s.cashReceived as number,
    p_due_date: s.dueDate as string,
    p_notes: s.notes,
    p_credit_override: s.creditOverride,
  })
  if (error) throw error
  const parsed = saleResultSchema.safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta de venta con formato inesperado.')
  return parsed.data
}

/** Pista de error de PostgreSQL (hint) para reaccionar en la interfaz. */
export function errorHint(error: unknown): string | null {
  return (error as { hint?: string | null } | null)?.hint ?? null
}

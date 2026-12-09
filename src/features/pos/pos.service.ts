import { z } from 'zod'
import { getSupabase } from '@/lib/supabase'
import { AppError, unwrap } from '@/lib/errors'
import type { Json } from '@/types/database'
import { sanitizeSearch } from '@/features/catalog/catalog.service'
import type { CartLine, PaymentInput, PresentationOption } from './cart'
import { resolveCode, type CodeMatch } from '@/features/scanner/scanner.service'
import { offlineStoreId } from '@/desktop/offlineContext'
import { offlineCloseCash, offlineOpenCash, offlineRegisters } from '@/desktop/offlineCash'
import {
  createOfflineSale, offlineCash, offlineCustomer, offlineCustomers, offlineFindByCode, offlineProducts, offlineSelling,
  offlineSettings, rememberCash,
} from '@/desktop/offlinePos'

/** Lo que necesita internet y no tiene versión sin conexión. */
const needsInternet = (what: string) => new AppError(`Sin internet no se puede ${what}. Se podrá cuando vuelva la conexión.`)

// ---------------------------------------------------------------------
// Configuración del negocio relevante para vender
// ---------------------------------------------------------------------
export interface SalesSettings {
  allow_negative_stock: boolean
  max_discount_percent: number
  require_open_cash_for_sales: boolean
  default_credit_days: number | null
  ticket_paper_width: string
  ticket_header: string | null
  ticket_footer: string | null
  ticket_show_logo: boolean
  invoice_prefix: string
}

export async function fetchSalesSettings(storeId: string): Promise<SalesSettings> {
  if (offlineSelling(storeId)) return offlineSettings(storeId)
  const res = await getSupabase()
    .from('business_settings')
    .select('allow_negative_stock, max_discount_percent, require_open_cash_for_sales, default_credit_days, ticket_paper_width, ticket_header, ticket_footer, ticket_show_logo, invoice_prefix')
    .eq('store_id', storeId)
    .maybeSingle()
  if (res.error) throw res.error
  if (!res.data) throw new AppError('No se encontró la configuración del establecimiento.')
  return res.data
}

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
  imagePath: string | null
  presentations: PresentationOption[]
}

type ListRow = { id: string | null; name: string | null; sku: string | null; barcode: string | null; base_unit_symbol: string | null; track_inventory: boolean | null; quantity: number | null; category_name: string | null; image_path: string | null }
type UnitRow = { id: string; product_id: string; name: string; factor: number; price: number; allows_fraction: boolean; is_base: boolean }

function toPosProducts(rows: ListRow[], units: UnitRow[]): PosProduct[] {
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
      imagePath: r.image_path,
      presentations: units
        .filter((u) => u.product_id === r.id)
        .map((u) => ({ id: u.id, name: u.name, factor: Number(u.factor), price: Number(u.price), allowsFraction: u.allows_fraction, isBase: u.is_base })),
    }))
    .filter((p) => p.presentations.length > 0)
}

async function withPresentations(rows: ListRow[]): Promise<PosProduct[]> {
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
  return toPosProducts(rows, units)
}

const LIST_COLUMNS = 'id, name, sku, barcode, base_unit_symbol, track_inventory, quantity, category_name, image_path'

export async function searchPosProducts(storeId: string, search: string): Promise<PosProduct[]> {
  if (offlineSelling(storeId)) return offlineProducts(storeId, search)
  let q = getSupabase().from('v_product_list').select(LIST_COLUMNS).eq('store_id', storeId).eq('active', true)
  const s = sanitizeSearch(search)
  if (s) q = q.or(`name.ilike.*${s}*,sku.ilike.*${s}*,barcode.eq.${s}`)
  const rows = unwrap(await q.order('name').limit(30))
  return withPresentations(rows)
}

/** Producto con sus presentaciones (dos consultas en paralelo). */
export async function fetchPosProduct(storeId: string, productId: string): Promise<PosProduct | null> {
  if (offlineSelling(storeId)) return (await offlineProducts(storeId, '')).find((p) => p.id === productId) ?? null
  const supa = getSupabase()
  const [rows, units] = await Promise.all([
    supa.from('v_product_list').select(LIST_COLUMNS).eq('store_id', storeId).eq('id', productId).eq('active', true),
    supa.from('product_units').select('id, product_id, name, factor, price, allows_fraction, is_base, sort_order')
      .eq('product_id', productId).eq('active', true).order('is_base', { ascending: false }).order('sort_order'),
  ])
  const [product] = toPosProducts(unwrap(rows), unwrap(units))
  return product ?? null
}

export type CodeLookup =
  | { status: 'found'; product: PosProduct; presentationId: string; match: CodeMatch }
  | { status: 'inactive'; match: CodeMatch }
  | { status: 'missing' }

/**
 * Busca lo que leyó el lector: código de barras de una presentación, del
 * producto o su SKU. Devuelve el producto listo para agregar al carrito.
 */
export async function lookupCode(storeId: string, code: string): Promise<CodeLookup> {
  if (offlineSelling(storeId)) {
    const r = await offlineFindByCode(storeId, code)
    return r ? { status: 'found', ...r, match: { productId: r.product.id, presentationId: r.presentationId, matchedBy: 'presentation', inactive: false, productName: r.product.name } } : { status: 'missing' }
  }
  const match = await resolveCode(storeId, code)
  if (!match) return { status: 'missing' }
  if (match.inactive) return { status: 'inactive', match }
  const product = await fetchPosProduct(storeId, match.productId)
  if (!product) return { status: 'inactive', match }
  const presentationId = match.presentationId ?? product.presentations.find((p) => p.isBase)?.id ?? product.presentations[0]?.id
  if (!presentationId || !product.presentations.some((p) => p.id === presentationId)) return { status: 'inactive', match }
  return { status: 'found', product, presentationId, match }
}

/** Búsqueda exacta por código (escrito a mano en el buscador y Enter). */
export async function findByCode(storeId: string, code: string): Promise<{ product: PosProduct; presentationId: string } | null> {
  const r = await lookupCode(storeId, code)
  return r.status === 'found' ? r : null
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
  if (offlineSelling(storeId)) return offlineCustomers(storeId, search)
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

/** Un cliente por id, con su saldo (para editar una venta ya hecha). Inactivo o sin permiso → null. */
export async function fetchPosCustomer(storeId: string, id: string): Promise<PosCustomer | null> {
  if (offlineSelling(storeId)) return offlineCustomer(storeId, id)
  const row = unwrap(await getSupabase().from('customers').select('id, full_name, phone, id_number, credit_limit, credit_days, credit_blocked')
    .eq('store_id', storeId).eq('id', id).maybeSingle())
  if (!row) return null
  const balances = await fetchBalances([row.id])
  return { ...row, credit_limit: Number(row.credit_limit), balance: balances.get(row.id) ?? 0 }
}

async function fetchBalances(ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map()
  const rows = unwrap(await getSupabase().from('customer_accounts').select('customer_id, balance').in('customer_id', ids))
  return new Map(rows.map((r) => [r.customer_id, Number(r.balance)]))
}

export interface NewCustomerInput { full_name: string; phone: string; id_number: string; credit_limit: number; credit_days: number | null }

export async function createCustomer(storeId: string, c: NewCustomerInput): Promise<PosCustomer> {
  if (offlineSelling(storeId)) throw needsInternet('registrar clientes nuevos')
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
  /** Lo anulado en esta caja (ya restado de ventas/abonos). */
  voided_same: num.optional().default(0),
  expected_amount: num,
  sales_count: num,
  card_total: num,
  transfer_total: num,
  credit_total: num,
  counted_amount: num.optional(),
  difference: num.optional(),
  /** Caja compartida: la abrió otra persona (el administrador). */
  opened_by_me: z.boolean().optional(),
  opened_by_name: z.string().nullable().optional(),
  /** Solo el administrador (o quien la abrió) la cierra. */
  can_close: z.boolean().optional(),
  /** Calculada en esta computadora, sin internet. */
  offline: z.boolean().optional(),
  /** Sin internet y sin la cifra completa (solo lo hecho desde la descarga). */
  partial: z.boolean().optional(),
})
export type CashSummary = z.infer<typeof cashSummarySchema>

export async function fetchMyCashSession(storeId: string): Promise<CashSummary | null> {
  if (offlineSelling(storeId)) return offlineCash(storeId)
  const { data, error } = await getSupabase().rpc('get_my_cash_session', { p_store_id: storeId })
  if (error) throw error
  if (data === null) { rememberCash(storeId, null); return null }
  const parsed = cashSummarySchema.safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta de caja con formato inesperado.')
  rememberCash(storeId, parsed.data)
  return parsed.data
}

export const cashOpenStatusKey = (storeId: string) => ['cash-open-status', storeId] as const
const openStatusSchema = z.object({ can_open: z.boolean(), manager: z.boolean(), opening_amount: num.nullable() })
export type CashOpenStatus = z.infer<typeof openStatusSchema>

/** ¿Puede esta persona abrir caja hoy? (el administrador siempre; un empleado, si lo autorizaron). */
export async function fetchCashOpenStatus(storeId: string): Promise<CashOpenStatus> {
  // Sin internet no se sabe: se deja abrir y la nube la marca para revisión si no tenía autorización.
  if (offlineSelling(storeId)) return { can_open: true, manager: false, opening_amount: null }
  const { data, error } = await getSupabase().rpc('cash_open_status', { p_store_id: storeId })
  if (error) throw error
  const parsed = openStatusSchema.safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta de caja con formato inesperado.')
  return parsed.data
}

/** La caja abierta se puede cerrar desde aquí (los datos viejos sin el campo: sí). */
export const canCloseCash = (s: CashSummary) => s.can_close !== false

export async function fetchRegisters(storeId: string) {
  if (offlineSelling(storeId)) return offlineRegisters(storeId)
  return unwrap(await getSupabase().from('cash_registers').select('id, name').eq('store_id', storeId).eq('active', true).order('name'))
}

export async function openCashSession(storeId: string, registerId: string, amount: number, notes: string): Promise<void> {
  if (offlineSelling(storeId)) return offlineOpenCash(storeId, registerId, amount, notes)
  const { error } = await getSupabase().rpc('open_cash_session', { p_store_id: storeId, p_register_id: registerId, p_opening_amount: amount, p_notes: notes })
  if (error) throw error
}

export async function closeCashSession(sessionId: string, counted: number, notes: string): Promise<CashSummary> {
  const offStore = offlineStoreId()
  if (offStore) return offlineCloseCash(offStore, sessionId, counted, notes)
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
  /** Cliente ocasional (solo nombre); se ignora si hay cliente registrado. */
  customerLabel?: string | null
  globalDiscount: number
  cashReceived: number | null
  dueDate: string | null
  notes: string
  creditOverride: boolean
}

const saleResultSchema = z.object({ sale_id: z.string(), invoice_code: z.string(), total: num, change_amount: num, existing: z.boolean() })
export type SaleResult = z.infer<typeof saleResultSchema>

export async function createSale(storeId: string, s: CreateSaleInput): Promise<SaleResult> {
  if (offlineSelling(storeId)) return createOfflineSale(storeId, s)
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
    ...(s.customerLabel && !s.customerId ? { p_customer_label: s.customerLabel } : {}),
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

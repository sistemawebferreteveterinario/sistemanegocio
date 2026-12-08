import { z } from 'zod'
import { summarizeItems, type ItemLine } from './customerItems'
import { getSupabase } from '@/lib/supabase'
import { AppError, unwrap } from '@/lib/errors'
import type { Json } from '@/types/database'
import { dayStartIso, nextDay, sanitizeSearch } from '@/features/catalog/catalog.service'
import { needsInternet, offlineSelling, offlineStoreId } from '@/desktop/offlineContext'
import {
  createOfflinePayment, offlineCustomerDetail, offlineCustomerList, offlinePayments, offlinePortfolio, offlineReceivables,
} from '@/desktop/offlinePayments'

export const customerKeys = {
  all: (storeId: string) => ['customers', storeId] as const,
  one: (id: string) => ['customer', id] as const,
}

const LIST_COLUMNS =
  'id, store_id, full_name, phone, address, id_number, credit_limit, credit_days, credit_blocked, active, notes, created_at, balance, available_credit, open_invoices, overdue_amount, oldest_due_date, is_overdue'

export interface CustomerFilters {
  search: string
  status: 'active' | 'inactive' | 'all'
  debt: 'all' | 'with_balance' | 'overdue' | 'blocked'
  page: number
  pageSize: number
}

function toCustomer(r: Record<string, unknown>) {
  return {
    id: String(r.id),
    store_id: String(r.store_id ?? ''),
    full_name: String(r.full_name ?? ''),
    phone: (r.phone as string | null) ?? null,
    address: (r.address as string | null) ?? null,
    id_number: (r.id_number as string | null) ?? null,
    credit_limit: Number(r.credit_limit ?? 0),
    credit_days: (r.credit_days as number | null) ?? null,
    credit_blocked: Boolean(r.credit_blocked),
    active: Boolean(r.active),
    notes: (r.notes as string | null) ?? null,
    created_at: String(r.created_at ?? ''),
    balance: Number(r.balance ?? 0),
    available_credit: Number(r.available_credit ?? 0),
    open_invoices: Number(r.open_invoices ?? 0),
    overdue_amount: Number(r.overdue_amount ?? 0),
    oldest_due_date: (r.oldest_due_date as string | null) ?? null,
    is_overdue: Boolean(r.is_overdue),
  }
}
export type Customer = ReturnType<typeof toCustomer>

export async function fetchCustomers(storeId: string, f: CustomerFilters) {
  if (offlineSelling(storeId)) return offlineCustomerList(storeId, f)
  let q = getSupabase().from('v_customer_list').select(LIST_COLUMNS, { count: 'exact' }).eq('store_id', storeId)
  if (f.status !== 'all') q = q.eq('active', f.status === 'active')
  if (f.debt === 'with_balance') q = q.gt('balance', 0)
  if (f.debt === 'overdue') q = q.eq('is_overdue', true)
  if (f.debt === 'blocked') q = q.eq('credit_blocked', true)
  const s = sanitizeSearch(f.search)
  if (s) q = q.or(`full_name.ilike.*${s}*,phone.ilike.*${s}*,id_number.ilike.*${s}*`)
  q = f.debt === 'all' ? q.order('full_name') : q.order('overdue_amount', { ascending: false }).order('balance', { ascending: false })
  const res = await q.range(f.page * f.pageSize, f.page * f.pageSize + f.pageSize - 1)
  return { total: res.count ?? 0, rows: unwrap(res).map((r) => toCustomer(r as Record<string, unknown>)) }
}

/** Totales de cartera del establecimiento. */
export async function fetchPortfolio(storeId: string) {
  if (offlineSelling(storeId)) return offlinePortfolio(storeId)
  const rows = unwrap(await getSupabase().from('v_customer_list').select('balance, overdue_amount').eq('store_id', storeId).gt('balance', 0))
  return {
    customers: rows.length,
    total: Math.round(rows.reduce((a, r) => a + Number(r.balance ?? 0), 0) * 100) / 100,
    overdue: Math.round(rows.reduce((a, r) => a + Number(r.overdue_amount ?? 0), 0) * 100) / 100,
  }
}

export async function fetchCustomer(id: string): Promise<Customer> {
  const off = offlineStoreId()
  if (off) return offlineCustomerDetail(off, id)
  const row = unwrap(await getSupabase().from('v_customer_list').select(LIST_COLUMNS).eq('id', id).maybeSingle())
  if (!row) throw new AppError('Cliente no encontrado o sin permiso para verlo.')
  return toCustomer(row as Record<string, unknown>)
}

export interface CustomerInput {
  full_name: string
  phone: string
  address: string
  id_number: string
  notes: string
  active: boolean
  /** Solo se envían si el usuario tiene credit.manage (la BD lo valida igualmente). */
  credit?: { credit_limit: number; credit_days: number | null; credit_blocked: boolean }
}

export async function saveCustomer(storeId: string, id: string | null, c: CustomerInput): Promise<string> {
  if (offlineSelling(storeId)) throw needsInternet(id ? 'modificar clientes' : 'registrar clientes nuevos')
  const base = {
    full_name: c.full_name.trim(),
    phone: c.phone.trim() || null,
    address: c.address.trim() || null,
    id_number: c.id_number.trim() || null,
    notes: c.notes.trim() || null,
    active: c.active,
    ...(c.credit ?? {}),
  }
  const supa = getSupabase()
  if (id) {
    const row = unwrap(await supa.from('customers').update(base).eq('id', id).select('id').maybeSingle())
    if (!row) throw new AppError('No tiene permiso para modificar este cliente.')
    return row.id
  }
  return unwrap(await supa.from('customers').insert({ store_id: storeId, ...base }).select('id').single()).id
}

// ---------------------------------------------------------------------
// Facturas pendientes, abonos y estado de cuenta
// ---------------------------------------------------------------------
async function invoiceCodes(saleIds: string[]) {
  if (saleIds.length === 0) return new Map<string, string>()
  const rows = unwrap(await getSupabase().from('sales').select('id, invoice_code').in('id', saleIds))
  return new Map(rows.map((r) => [r.id, r.invoice_code]))
}

/**
 * Facturas del cliente (sin anuladas) con sus productos. onlyCredit: solo las que tuvieron crédito.
 * Quien no ve todas las ventas solo recibe las suyas (lo decide la base de datos).
 */
export async function fetchCustomerItems(customerId: string, onlyCredit: boolean) {
  const supa = getSupabase()
  let q = supa.from('sales').select('id, invoice_code, created_at, credit_amount, total')
    .eq('customer_id', customerId).neq('status', 'voided').order('created_at', { ascending: false }).limit(300)
  if (onlyCredit) q = q.gt('credit_amount', 0)
  const sales = unwrap(await q).map((s) => ({ ...s, credit_amount: Number(s.credit_amount), total: Number(s.total) }))
  const lines: ItemLine[] = []
  for (let i = 0; i < sales.length; i += 100) {
    const ids = sales.slice(i, i + 100).map((s) => s.id)
    const rows = unwrap(await supa.from('sale_items').select('sale_id, line_no, product_id, product_name, unit_name, quantity, unit_price, line_total').in('sale_id', ids).order('line_no'))
    for (const r of rows) lines.push({ sale_id: r.sale_id, product_id: r.product_id, product_name: r.product_name, unit_name: r.unit_name, quantity: Number(r.quantity), unit_price: Number(r.unit_price), line_total: Number(r.line_total) })
  }
  return { sales, lines, summary: summarizeItems(sales, lines) }
}

/** Productos de una factura (para verlos sin salir de la lista). */
export async function fetchSaleLines(saleId: string) {
  const rows = unwrap(await getSupabase().from('sale_items').select('line_no, product_name, unit_name, quantity, unit_price, line_total').eq('sale_id', saleId).order('line_no'))
  return rows.map((r) => ({ ...r, quantity: Number(r.quantity), unit_price: Number(r.unit_price), line_total: Number(r.line_total) }))
}

export async function fetchOpenReceivables(customerId: string) {
  const off = offlineStoreId()
  if (off) return offlineReceivables(off, customerId)
  const rows = unwrap(
    await getSupabase()
      .from('receivables')
      .select('id, sale_id, original_amount, paid_amount, balance, due_date, created_at')
      .eq('customer_id', customerId)
      .eq('status', 'open')
      .order('due_date', { ascending: true, nullsFirst: false })
      .order('created_at'),
  )
  const codes = await invoiceCodes(rows.map((r) => r.sale_id))
  return rows.map((r) => ({
    ...r,
    original_amount: Number(r.original_amount),
    paid_amount: Number(r.paid_amount),
    balance: Number(r.balance ?? 0),
    invoice_code: codes.get(r.sale_id) ?? '—',
  }))
}
export type OpenReceivable = Awaited<ReturnType<typeof fetchOpenReceivables>>[number]

const PAYMENT_COLUMNS = 'id, payment_number, offline_code, customer_id, amount, method, reference, notes, balance_before, balance_after, status, created_by, created_at, voided_by, voided_at, void_reason, bank_account_id, replaces_payment_id'

export interface PaymentFilters { customerId?: string; status: 'all' | 'applied' | 'voided'; from: string; to: string; page: number; pageSize: number }

export async function fetchPayments(storeId: string, f: PaymentFilters, timeZone: string) {
  if (offlineSelling(storeId)) return offlinePayments(storeId, f)
  let q = getSupabase().from('customer_payments').select(PAYMENT_COLUMNS, { count: 'exact' }).eq('store_id', storeId)
  if (f.customerId) q = q.eq('customer_id', f.customerId)
  if (f.status !== 'all') q = q.eq('status', f.status)
  if (f.from) q = q.gte('created_at', dayStartIso(f.from, timeZone))
  if (f.to) q = q.lt('created_at', dayStartIso(nextDay(f.to), timeZone))
  const res = await q.order('created_at', { ascending: false }).range(f.page * f.pageSize, f.page * f.pageSize + f.pageSize - 1)
  const rows = unwrap(res)
  const names = await customerNames([...new Set(rows.map((r) => r.customer_id))])
  return { total: res.count ?? 0, rows: rows.map((r) => ({ ...r, customer_name: names.get(r.customer_id) ?? '', code: undefined as string | undefined, local: false })) }
}
export type PaymentRow = Awaited<ReturnType<typeof fetchPayments>>['rows'][number]

async function customerNames(ids: string[]) {
  if (ids.length === 0) return new Map<string, string>()
  const rows = unwrap(await getSupabase().from('customers').select('id, full_name').in('id', ids))
  return new Map(rows.map((r) => [r.id, r.full_name]))
}

export async function fetchPayment(id: string) {
  const supa = getSupabase()
  const p = unwrap(await supa.from('customer_payments').select(`store_id, ${PAYMENT_COLUMNS}`).eq('id', id).maybeSingle())
  if (!p) throw new AppError('Recibo no encontrado o sin permiso para verlo.')
  const [allocs, customer, user] = await Promise.all([
    supa.from('payment_allocations').select('id, receivable_id, amount').eq('payment_id', id),
    supa.from('customers').select('full_name, phone, id_number').eq('id', p.customer_id).maybeSingle(),
    supa.from('profiles').select('full_name, email').eq('id', p.created_by).maybeSingle(),
  ])
  const allocations = unwrap(allocs)
  const recs = allocations.length
    ? unwrap(await supa.from('receivables').select('id, sale_id').in('id', allocations.map((a) => a.receivable_id)))
    : []
  const codes = await invoiceCodes(recs.map((r) => r.sale_id))
  // Abono que corrige a otro: número del recibo original.
  const prev = p.replaces_payment_id
    ? unwrap(await supa.from('customer_payments').select('payment_number').eq('id', p.replaces_payment_id).maybeSingle())
    : null
  const saleOf = new Map(recs.map((r) => [r.id, r.sale_id]))
  const u = unwrap(user)
  return {
    ...p,
    customer: unwrap(customer),
    cashier: u ? u.full_name || u.email || '' : '',
    replaces_number: prev ? prev.payment_number : null,
    allocations: allocations.map((a) => ({ ...a, invoice_code: codes.get(saleOf.get(a.receivable_id) ?? '') ?? '—' })),
  }
}
export type PaymentDetail = Awaited<ReturnType<typeof fetchPayment>>

export interface StatementLine {
  id: number
  created_at: string
  movement_type: string
  amount: number
  balance_after: number
  description: string | null
  document: string
  sale_id: string | null
  payment_id: string | null
  /** Productos de la venta (solo en cargos por venta; vacío si el usuario no puede ver esa venta). */
  items: StatementItem[]
}

export interface StatementItem {
  product_name: string
  quantity: number
  unit_name: string
  unit_symbol: string | null
  line_total: number
}

/** Productos de cada venta, en el orden en que se facturaron. */
async function saleItemsBySale(saleIds: string[]) {
  const out = new Map<string, StatementItem[]>()
  for (let i = 0; i < saleIds.length; i += 200) {
    const rows = unwrap(await getSupabase().from('sale_items')
      .select('sale_id, line_no, product_name, quantity, unit_name, unit_symbol, line_total')
      .in('sale_id', saleIds.slice(i, i + 200)).order('line_no'))
    for (const r of rows) {
      const list = out.get(r.sale_id) ?? []
      list.push({ product_name: r.product_name, quantity: Number(r.quantity), unit_name: r.unit_name, unit_symbol: r.unit_symbol, line_total: Number(r.line_total) })
      out.set(r.sale_id, list)
    }
  }
  return out
}

/** Estado de cuenta: saldo inicial al comienzo del período + movimientos del libro mayor. */
export async function fetchStatement(customerId: string, from: string, to: string, timeZone: string) {
  if (offlineStoreId()) throw needsInternet('ver el estado de cuenta')
  const supa = getSupabase()
  const cols = 'id, created_at, movement_type, amount, balance_after, description, sale_id, payment_id'
  let q = supa.from('customer_account_movements').select(cols).eq('customer_id', customerId)
  if (from) q = q.gte('created_at', dayStartIso(from, timeZone))
  if (to) q = q.lt('created_at', dayStartIso(nextDay(to), timeZone))
  const rows = unwrap(await q.order('id').limit(2000))
  let opening = 0
  if (from) {
    const prev = unwrap(await supa.from('customer_account_movements').select('balance_after').eq('customer_id', customerId)
      .lt('created_at', dayStartIso(from, timeZone)).order('id', { ascending: false }).limit(1))
    opening = Number(prev[0]?.balance_after ?? 0)
  }
  const saleIds = [...new Set(rows.map((r) => r.sale_id).filter((x): x is string => !!x))]
  const payIds = [...new Set(rows.map((r) => r.payment_id).filter((x): x is string => !!x))]
  const chargeSaleIds = [...new Set(rows.filter((r) => r.movement_type === 'charge' && r.sale_id).map((r) => r.sale_id as string))]
  const [codes, pays, items] = await Promise.all([
    invoiceCodes(saleIds),
    payIds.length ? supa.from('customer_payments').select('id, payment_number').in('id', payIds) : Promise.resolve({ data: [], error: null }),
    saleItemsBySale(chargeSaleIds),
  ])
  const payNum = new Map(unwrap(pays).map((p) => [p.id, receiptCode(p.payment_number)]))
  const lines: StatementLine[] = rows.map((r) => ({
    ...r,
    amount: Number(r.amount),
    balance_after: Number(r.balance_after),
    document: r.sale_id ? codes.get(r.sale_id) ?? '—' : r.payment_id ? payNum.get(r.payment_id) ?? '—' : '—',
    items: r.movement_type === 'charge' && r.sale_id ? items.get(r.sale_id) ?? [] : [],
  }))
  const charges = lines.filter((l) => l.amount > 0).reduce((a, l) => a + l.amount, 0)
  const credits = lines.filter((l) => l.amount < 0).reduce((a, l) => a - l.amount, 0)
  return {
    opening,
    lines,
    charges: Math.round(charges * 100) / 100,
    credits: Math.round(credits * 100) / 100,
    closing: lines.length ? lines[lines.length - 1]!.balance_after : opening,
  }
}
export type Statement = Awaited<ReturnType<typeof fetchStatement>>

// ---------------------------------------------------------------------
// Abonos
// ---------------------------------------------------------------------
export interface PaymentInput {
  clientOpId: string
  customerId: string
  amount: number
  method: 'cash' | 'card' | 'transfer'
  reference: string
  notes: string
  allocations: Array<{ receivable_id: string; amount: number }> | null
  bankAccountId: string | null
}

const payResultSchema = z.object({
  payment_id: z.string(), payment_number: z.coerce.number(), balance_after: z.coerce.number(), existing: z.boolean(),
  /** Recibo del equipo (F1-R000001) cuando se cobró sin internet. */
  code: z.string().optional(),
})
export type PaymentResult = z.infer<typeof payResultSchema>

export async function registerPayment(storeId: string, p: PaymentInput): Promise<PaymentResult> {
  if (offlineSelling(storeId)) return createOfflinePayment(storeId, p)
  const { data, error } = await getSupabase().rpc('register_customer_payment', {
    p_store_id: storeId,
    p_client_op_id: p.clientOpId,
    p_customer_id: p.customerId,
    p_amount: p.amount,
    p_method: p.method,
    p_reference: p.reference,
    p_notes: p.notes,
    // La RPC acepta NULL (aplicación automática a las facturas más antiguas).
    p_allocations: p.allocations as unknown as Json,
    // Tarjeta/transferencia: cuenta donde entra el dinero (NULL en efectivo).
    p_bank_account_id: (p.method === 'cash' ? null : p.bankAccountId) as string,
  })
  if (error) throw error
  const parsed = payResultSchema.safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta de abono con formato inesperado.')
  return parsed.data
}

export async function voidPayment(storeId: string, paymentId: string, reason: string): Promise<void> {
  if (offlineSelling(storeId) || paymentId.startsWith('local-')) throw needsInternet('anular abonos')
  const { error } = await getSupabase().rpc('void_customer_payment', { p_store_id: storeId, p_payment_id: paymentId, p_reason: reason })
  if (error) throw error
}

const correctResultSchema = z.object({ payment_id: z.string(), payment_number: z.coerce.number(), existing: z.boolean() })

/** Corrige un abono: anula el original y registra el corregido (misma fecha y facturas) en una sola operación. */
export async function correctPayment(storeId: string, p: {
  paymentId: string; clientOpId: string; amount: number; method: 'cash' | 'card' | 'transfer'; reason: string; bankAccountId: string | null; reference: string
}) {
  if (offlineSelling(storeId) || p.paymentId.startsWith('local-')) throw needsInternet('corregir abonos')
  const { data, error } = await getSupabase().rpc('correct_customer_payment', {
    p_store_id: storeId, p_payment_id: p.paymentId, p_client_op_id: p.clientOpId, p_amount: p.amount, p_method: p.method,
    p_reason: p.reason, p_bank_account_id: (p.method === 'cash' ? null : p.bankAccountId) as string,
    p_reference: (p.method === 'cash' ? null : p.reference.trim() || null) as string,
  })
  if (error) throw error
  const parsed = correctResultSchema.safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta de corrección con formato inesperado.')
  return parsed.data
}

export const receiptCode = (n: number) => `R-${String(n).padStart(6, '0')}`
/** Número que se muestra: el del equipo si aún no llegó a la nube; si no, el de la nube (y el del equipo entre paréntesis). */
export const paymentLabel = (p: { payment_number: number; code?: string | null; offline_code?: string | null }) =>
  p.code ? p.code : p.offline_code ? `${receiptCode(p.payment_number)} (${p.offline_code})` : receiptCode(p.payment_number)
export const METHOD_LABEL: Record<string, string> = { cash: 'Efectivo', card: 'Tarjeta', transfer: 'Transferencia' }
export const MOVEMENT_LABEL: Record<string, string> = {
  charge: 'Venta al crédito', charge_void: 'Anulación de venta', payment: 'Abono', payment_void: 'Anulación de abono', adjustment: 'Ajuste',
}

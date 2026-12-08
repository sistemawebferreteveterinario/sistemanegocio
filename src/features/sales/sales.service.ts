import { z } from 'zod'
import { getSupabase } from '@/lib/supabase'
import { AppError, unwrap } from '@/lib/errors'
import type { Json } from '@/types/database'
import { dayStartIso, nextDay, sanitizeSearch } from '@/features/catalog/catalog.service'
import type { PaymentInput } from '@/features/pos/cart'

// Columnas visibles (los costos no se exponen por permisos de columna).
const SALE_COLUMNS =
  'id, invoice_code, sale_number, customer_id, cash_session_id, sale_type, status, subtotal, discount_total, total, paid_amount, credit_amount, cash_received, change_amount, customer_prev_balance, customer_new_balance, due_date, notes, created_by, created_at, voided_by, voided_at, void_reason, replaces_sale_id, replaced_by_sale_id, edited_by, customer_label'
const ITEM_COLUMNS = 'id, line_no, product_id, product_unit_id, product_name, product_sku, unit_name, unit_symbol, quantity, base_quantity, unit_price, discount_amount, line_total'

export interface SaleFilters {
  search: string
  status: 'all' | 'completed' | 'voided'
  type: 'all' | 'cash' | 'credit' | 'mixed'
  from: string
  to: string
  page: number
  pageSize: number
}

async function namesFor(customerIds: string[], userIds: string[]) {
  const supa = getSupabase()
  const [customers, users] = await Promise.all([
    customerIds.length ? supa.from('customers').select('id, full_name').in('id', customerIds) : Promise.resolve({ data: [], error: null }),
    userIds.length ? supa.from('profiles').select('id, full_name, email').in('id', userIds) : Promise.resolve({ data: [], error: null }),
  ])
  return {
    customer: new Map(unwrap(customers).map((c) => [c.id, c.full_name])),
    user: new Map(unwrap(users).map((u) => [u.id, u.full_name || u.email || ''])),
  }
}

export async function fetchSales(storeId: string, f: SaleFilters, timeZone: string) {
  const dayStart = (d: string) => dayStartIso(d, timeZone)
  let q = getSupabase().from('sales').select(SALE_COLUMNS, { count: 'exact' }).eq('store_id', storeId)
  if (f.status !== 'all') q = q.eq('status', f.status)
  if (f.type !== 'all') q = q.eq('sale_type', f.type)
  if (f.from) q = q.gte('created_at', dayStart(f.from))
  if (f.to) q = q.lt('created_at', dayStart(nextDay(f.to)))
  const s = sanitizeSearch(f.search)
  if (s) q = q.ilike('invoice_code', `%${s}%`)
  const res = await q.order('created_at', { ascending: false }).range(f.page * f.pageSize, f.page * f.pageSize + f.pageSize - 1)
  const rows = unwrap(res)
  const names = await namesFor(
    [...new Set(rows.map((r) => r.customer_id).filter((x): x is string => !!x))],
    [...new Set(rows.map((r) => r.created_by))],
  )
  return {
    total: res.count ?? 0,
    rows: rows.map((r) => ({ ...r, customer_name: r.customer_id ? names.customer.get(r.customer_id) ?? '' : r.customer_label, seller_name: names.user.get(r.created_by) ?? '' })),
  }
}
export type SaleRow = Awaited<ReturnType<typeof fetchSales>>['rows'][number]

export async function fetchSale(saleId: string) {
  const supa = getSupabase()
  const sale = unwrap(await supa.from('sales').select(`store_id, ${SALE_COLUMNS}`).eq('id', saleId).maybeSingle())
  if (!sale) throw new AppError('Venta no encontrada o sin permiso para verla.')
  const [items, payments, names] = await Promise.all([
    supa.from('sale_items').select(ITEM_COLUMNS).eq('sale_id', saleId).order('line_no'),
    supa.from('sale_payments').select('id, method, amount, reference, bank_account_id').eq('sale_id', saleId),
    namesFor(sale.customer_id ? [sale.customer_id] : [], [sale.created_by, ...(sale.voided_by ? [sale.voided_by] : []), ...(sale.edited_by ? [sale.edited_by] : [])]),
  ])
  const pays = unwrap(payments)
  // Nombre de la cuenta bancaria; quien no tiene «Bancos» solo ve las activas (si no, «Cuenta bancaria»).
  const accIds = [...new Set(pays.map((p) => p.bank_account_id).filter((x): x is string => !!x))]
  const accs = accIds.length ? (await supa.from('bank_accounts').select('id, name, bank_name').in('id', accIds)).data ?? [] : []
  const accName = new Map(accs.map((a) => [a.id, `${a.name} · ${a.bank_name}`]))
  // Abonos ya aplicados a la factura de crédito (impiden anular). Sin permiso de clientes se omite.
  const paidOnCredit = Number(sale.credit_amount) > 0
    ? Number((await supa.from('receivables').select('paid_amount').eq('sale_id', saleId).maybeSingle()).data?.paid_amount ?? 0)
    : 0
  return {
    ...sale,
    customer_name: sale.customer_id ? names.customer.get(sale.customer_id) ?? '' : sale.customer_label,
    seller_name: names.user.get(sale.created_by) ?? '',
    voided_by_name: sale.voided_by ? names.user.get(sale.voided_by) ?? '' : null,
    edited_by_name: sale.edited_by ? names.user.get(sale.edited_by) ?? '' : null,
    // Número de la venta que reemplazó a esta, o de la que esta reemplaza (ediciones).
    replaced_by_invoice: sale.replaced_by_sale_id ? await invoiceOf(sale.replaced_by_sale_id) : null,
    replaces_invoice: sale.replaces_sale_id ? await invoiceOf(sale.replaces_sale_id) : null,
    items: unwrap(items),
    payments: pays.map((p) => ({ ...p, bank_account_name: p.bank_account_id ? accName.get(p.bank_account_id) ?? 'Cuenta bancaria' : null })),
    paid_on_credit: paidOnCredit,
  }
}
export type SaleDetail = Awaited<ReturnType<typeof fetchSale>>

async function invoiceOf(saleId: string): Promise<string> {
  const { data } = await getSupabase().from('sales').select('invoice_code').eq('id', saleId).maybeSingle()
  return data?.invoice_code ?? ''
}

/** Datos extra de las presentaciones de la venta (¿admite fracciones?). */
export async function fetchUnitFlags(unitIds: string[]): Promise<Map<string, boolean>> {
  if (unitIds.length === 0) return new Map()
  const rows = unwrap(await getSupabase().from('product_units').select('id, allows_fraction').in('id', unitIds))
  return new Map(rows.map((r) => [r.id, r.allows_fraction]))
}

export interface EditSaleInput {
  clientOpId: string
  reason: string
  items: Array<{ product_unit_id: string; quantity: number; discount_amount: number; source_item_id?: string }>
  payments: PaymentInput[]
  customerId: string | null
  /** ISO; null = conservar la fecha original. */
  saleDate: string | null
  dueDate: string | null
  notes: string | null
  creditOverride: boolean
}

const editResultSchema = z.object({
  sale_id: z.string(),
  invoice_code: z.string(),
  total: z.coerce.number(),
  previous_invoice: z.string().optional(),
  previous_total: z.coerce.number().optional(),
  existing: z.boolean(),
})
export type EditSaleResult = z.infer<typeof editResultSchema>

/**
 * Edita una venta: el servidor anula la original y registra la corregida
 * con un número nuevo, en una sola transacción. Si se repite con el mismo
 * clientOpId (doble clic, internet intermitente), devuelve la misma edición.
 */
export async function editSale(storeId: string, saleId: string, e: EditSaleInput): Promise<EditSaleResult> {
  const payments = e.payments.filter((p) => p.amount > 0)
    .map((p) => ({ method: p.method, amount: p.amount, reference: p.reference ?? null, bank_account_id: p.bank_account_id ?? null }))
  const { data, error } = await getSupabase().rpc('edit_sale', {
    p_store_id: storeId,
    p_sale_id: saleId,
    p_client_op_id: e.clientOpId,
    p_reason: e.reason,
    p_items: e.items as unknown as Json,
    p_payments: payments as unknown as Json,
    // La RPC acepta NULL en los opcionales (los tipos generados no lo expresan).
    p_customer_id: e.customerId as string,
    p_sale_date: e.saleDate as string,
    p_due_date: e.dueDate as string,
    p_notes: e.notes as string,
    p_credit_override: e.creditOverride,
  })
  if (error) throw error
  const parsed = editResultSchema.safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta de edición con formato inesperado.')
  return parsed.data
}

const costsSchema = z.object({
  cost_total: z.coerce.number(),
  profit: z.coerce.number(),
  lines: z.array(z.object({ line_no: z.coerce.number(), unit_cost: z.coerce.number(), cost_total: z.coerce.number() })),
})
export async function fetchSaleCosts(saleId: string) {
  const { data, error } = await getSupabase().rpc('get_sale_costs', { p_sale_id: saleId })
  if (error) throw error
  const parsed = costsSchema.safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta de costos con formato inesperado.')
  return parsed.data
}

export async function voidSale(storeId: string, saleId: string, reason: string): Promise<void> {
  const { error } = await getSupabase().rpc('void_sale', { p_store_id: storeId, p_sale_id: saleId, p_reason: reason })
  if (error) throw error
}

export async function fetchTicketStore(storeId: string) {
  const supa = getSupabase()
  const [store, settings] = await Promise.all([
    supa.from('stores').select('name, legal_name, tax_id, address, phone, logo_path, currency_symbol, timezone').eq('id', storeId).single(),
    supa.from('business_settings').select('ticket_paper_width, ticket_header, ticket_footer, ticket_show_logo').eq('store_id', storeId).single(),
  ])
  const s = unwrap(store)
  const b = unwrap(settings)
  let logoUrl: string | null = null
  if (b.ticket_show_logo && s.logo_path) {
    const signed = await supa.storage.from('store-assets').createSignedUrl(s.logo_path, 300)
    logoUrl = signed.data?.signedUrl ?? null
  }
  return { ...s, ...b, logoUrl }
}

export const PAYMENT_LABEL: Record<string, string> = { cash: 'Efectivo', card: 'Tarjeta', transfer: 'Transferencia' }
export const TYPE_LABEL: Record<string, string> = { cash: 'Contado', credit: 'Crédito', mixed: 'Pagó una parte + crédito' }

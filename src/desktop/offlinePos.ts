/**
 * Fase 3 — Vender sin internet.
 *
 * Cuando el programa de escritorio no tiene internet, el punto de venta usa la
 * copia descargada (productos, precios, existencias, clientes, bancos) y guarda
 * la venta en la cola local con el número de la serie del equipo (F1-000001…).
 * Las existencias y los saldos que se muestran ya descuentan lo vendido en este
 * equipo que todavía no está reflejado en la nube.
 */
import { AppError } from '@/lib/errors'
import type { CartLine, PaymentInput } from '@/features/pos/cart'
import { cartTotals, lineBaseQty, lineNet, presentationOf, round2 } from '@/features/pos/cart'
import type { CashSummary, CreateSaleInput, PosCustomer, PosProduct, SaleResult, SalesSettings } from '@/features/pos/pos.service'
import type { BankChoices } from '@/features/banks/banks.service'
import { isDesktop } from './platform'
import { getConnectionState } from './connection'
import { getSnapshot, type OfflineSnapshot } from './offlineData'
import { enqueueSale, listQueue, unsyncedEffects, type OfflineReceipt, type OfflineSaleOp } from './offlineQueue'

/** Persona con sesión (la que vende). La fija AuthProvider. */
let actor: { userId: string; name: string } | null = null
export function setOfflineActor(a: { userId: string; name: string } | null) { actor = a }

/** ¿Este punto de venta trabaja ahora con la copia local? */
export function offlineSelling(storeId: string): boolean {
  return isDesktop() && getConnectionState() === 'offline' && !!getSnapshot(storeId)
}

function requireSnapshot(storeId: string): OfflineSnapshot {
  const s = getSnapshot(storeId)
  if (!s) throw new AppError('Sin internet y sin datos descargados en esta computadora.')
  return s
}

// ---------------------------------------------------------------- Búsquedas

const norm = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
const n = (v: unknown) => Number(v ?? 0)

export function toPosProducts(s: OfflineSnapshot, sold: Map<string, number>): PosProduct[] {
  const byProduct = new Map<string, OfflineSnapshot['presentations']>()
  for (const p of s.presentations) {
    const list = byProduct.get(p.product_id) ?? []
    list.push(p)
    byProduct.set(p.product_id, list)
  }
  return s.products
    .map((p) => ({
      id: p.id,
      name: p.name,
      sku: p.sku ?? '',
      barcode: p.barcode,
      baseSymbol: p.base_unit_symbol,
      trackInventory: p.track_inventory,
      stock: round2(n(p.quantity) - (sold.get(p.id) ?? 0)),
      categoryName: p.category_name,
      imagePath: p.image_path,
      presentations: (byProduct.get(p.id) ?? [])
        .slice()
        .sort((a, b) => Number(b.is_base) - Number(a.is_base) || n(a.sort_order) - n(b.sort_order))
        .map((u) => ({ id: u.id, name: u.name, factor: n(u.factor), price: n(u.price), allowsFraction: u.allows_fraction, isBase: u.is_base })),
    }))
    .filter((p) => p.presentations.length > 0)
}

export function filterProducts(list: PosProduct[], search: string, limit = 30): PosProduct[] {
  const q = norm(search)
  if (!q) return list.slice(0, limit)
  return list.filter((p) => norm(p.name).includes(q) || norm(p.sku).includes(q) || p.barcode === search.trim()).slice(0, limit)
}

/** Lo que leyó el lector: código de una presentación, del producto o su SKU. */
export function matchCode(s: OfflineSnapshot, list: PosProduct[], code: string): { product: PosProduct; presentationId: string } | null {
  const c = code.trim()
  if (!c) return null
  const pres = s.presentations.find((u) => u.barcode === c)
  const productId = pres?.product_id ?? s.products.find((p) => p.barcode === c || (p.sku ?? '').toLowerCase() === c.toLowerCase())?.id
  const product = productId ? list.find((p) => p.id === productId) : undefined
  if (!product) return null
  const presentationId = pres?.id ?? product.presentations.find((x) => x.isBase)?.id ?? product.presentations[0]?.id
  return presentationId ? { product, presentationId } : null
}

export function filterCustomers(s: OfflineSnapshot, search: string, owed: Map<string, number>, limit = 15): PosCustomer[] {
  const q = norm(search)
  return s.customers
    .filter((c) => !q || norm(c.full_name).includes(q) || norm(c.phone ?? '').includes(q) || norm(c.id_number ?? '').includes(q))
    .slice(0, limit)
    .map((c) => ({
      id: c.id, full_name: c.full_name, phone: c.phone, id_number: c.id_number, credit_limit: n(c.credit_limit),
      credit_days: c.credit_days, credit_blocked: c.credit_blocked, balance: round2(n(c.balance) + (owed.get(c.id) ?? 0)),
    }))
}

async function effects(s: OfflineSnapshot) {
  return unsyncedEffects(await listQueue(s.store.id), s.generated_at)
}

export async function offlineProducts(storeId: string, search: string): Promise<PosProduct[]> {
  const s = requireSnapshot(storeId)
  return filterProducts(toPosProducts(s, (await effects(s)).stock), search)
}

export async function offlineFindByCode(storeId: string, code: string) {
  const s = requireSnapshot(storeId)
  return matchCode(s, toPosProducts(s, (await effects(s)).stock), code)
}

export async function offlineCustomers(storeId: string, search: string, limit = 15): Promise<PosCustomer[]> {
  const s = requireSnapshot(storeId)
  return filterCustomers(s, search, (await effects(s)).credit, limit)
}

export async function offlineCustomer(storeId: string, id: string): Promise<PosCustomer | null> {
  return (await offlineCustomers(storeId, '', Number.MAX_SAFE_INTEGER)).find((c) => c.id === id) ?? null
}

export function offlineSettings(storeId: string): SalesSettings {
  const st = requireSnapshot(storeId).settings as Record<string, unknown>
  return {
    allow_negative_stock: !!st.allow_negative_stock,
    max_discount_percent: n(st.max_discount_percent),
    require_open_cash_for_sales: st.require_open_cash_for_sales !== false,
    default_credit_days: st.default_credit_days == null ? null : n(st.default_credit_days),
    ticket_paper_width: String(st.ticket_paper_width ?? '80mm'),
    ticket_header: (st.ticket_header as string | null) ?? null,
    ticket_footer: (st.ticket_footer as string | null) ?? null,
    ticket_show_logo: false,
    invoice_prefix: String(st.invoice_prefix ?? ''),
  }
}

export function offlineBankChoices(storeId: string): BankChoices {
  const s = requireSnapshot(storeId)
  const st = s.settings as Record<string, unknown>
  return {
    accounts: s.bank_accounts.map((a) => ({ id: a.id, name: a.name, bank_name: a.bank_name ?? '', accepts_card: a.accepts_card, accepts_transfer: a.accepts_transfer })),
    defaultCard: (st.default_card_account_id as string | null) ?? null,
    defaultTransfer: (st.default_transfer_account_id as string | null) ?? null,
  }
}

// ---------------------------------------------------------------- Caja

/** Última caja conocida de cada persona (se guarda con internet para usarla sin él). */
const cashKey = (storeId: string, userId: string) => `pos.cash.${storeId}.${userId}`
type KnownCash = { session_id: string; register_id: string; register_name: string; opened_at: string } | null

export function rememberCash(storeId: string, c: CashSummary | null) {
  if (!isDesktop() || !actor) return
  const userId = actor.userId
  const v: KnownCash = c ? { session_id: c.session_id, register_id: c.register_id, register_name: c.register_name, opened_at: c.opened_at } : null
  window.localStorage.setItem(cashKey(storeId, userId), JSON.stringify(v))
}

export function offlineCash(storeId: string): CashSummary | null {
  const s = requireSnapshot(storeId)
  if (!actor) return null
  let known: KnownCash | undefined
  try {
    const raw = window.localStorage.getItem(cashKey(storeId, actor.userId))
    if (raw !== null) known = JSON.parse(raw) as KnownCash
  } catch { /* dato dañado */ }
  if (known === undefined) {
    const o = s.open_sessions.find((x) => x.opened_by === actor?.userId)
    known = o ? { session_id: o.id, register_id: o.register_id, register_name: s.registers.find((r) => r.id === o.register_id)?.name ?? 'Caja', opened_at: o.opened_at } : null
  }
  if (!known) return null
  return {
    ...known, opening_amount: 0, cash_sales: 0, cash_payments: 0, income: 0, expense: 0, refunds: 0, expected_amount: 0,
    sales_count: 0, card_total: 0, transfer_total: 0, credit_total: 0, offline: true,
  }
}

// ---------------------------------------------------------------- Venta

export interface OfflineSaleContext {
  storeId: string
  series: string
  serverLast: number
  seller: { userId: string; name: string }
  customer: PosCustomer | null
  cashSessionId: string | null
  timeZone: string
  defaultCreditDays: number | null
  now?: Date
}

/** Arma lo que se envía y el ticket. Valida lo mismo que la nube con lo que se sabe sin internet. */
export function buildOfflineSale(input: CreateSaleInput, ctx: OfflineSaleContext, invoice: string): { data: OfflineSaleOp; receipt: OfflineReceipt } {
  if (input.lines.length === 0) throw new AppError('La venta no tiene productos.')
  const totals = cartTotals(input.lines, input.globalDiscount)
  const payments = input.payments.filter((p) => p.amount > 0)
  const paid = round2(payments.reduce((a, p) => a + p.amount, 0))
  if (paid > totals.total + 0.001) throw new AppError('Los pagos superan el total.')
  const cash = round2(payments.filter((p) => p.method === 'cash').reduce((a, p) => a + p.amount, 0))
  const credit = round2(totals.total - paid)
  if (credit > 0 && !ctx.customer) throw new AppError('Para vender al crédito seleccione un cliente.')
  if (credit > 0 && ctx.customer?.credit_blocked) throw new AppError(`El crédito de ${ctx.customer.full_name} está bloqueado.`)
  const received = cash > 0 ? round2(input.cashReceived ?? cash) : 0
  if (received < cash) throw new AppError('El efectivo recibido es menor que el monto en efectivo.')
  const at = (ctx.now ?? new Date()).toISOString()
  const prev = ctx.customer?.balance ?? 0
  const days = ctx.customer?.credit_days ?? ctx.defaultCreditDays
  const due = credit > 0 ? (input.dueDate ?? (days != null ? addDays(localDate(at, ctx.timeZone), days) : null)) : null
  const lineDiscounts = distribute(input.lines, totals.globalDiscount)

  const data: OfflineSaleOp = {
    op_id: input.clientOpId,
    seller_id: ctx.seller.userId,
    occurred_at: at,
    invoice_code: invoice,
    items: input.lines.map((l) => ({
      product_unit_id: l.presentationId, quantity: l.quantity, discount_amount: l.discount, unit_price: presentationOf(l).price,
    })),
    payments: payments.map((p: PaymentInput) => ({ method: p.method, amount: p.amount, reference: p.reference ?? null, bank_account_id: p.bank_account_id ?? null })),
    customer_id: ctx.customer?.id ?? null,
    global_discount: totals.globalDiscount,
    cash_received: cash > 0 ? received : null,
    due_date: due,
    notes: input.notes,
    cash_session_id: ctx.cashSessionId,
  }
  const receipt: OfflineReceipt = {
    invoice_code: invoice,
    created_at: at,
    seller_name: ctx.seller.name,
    customer_id: ctx.customer?.id ?? null,
    customer_name: ctx.customer?.full_name ?? null,
    prev_balance: prev,
    credit,
    new_balance: round2(prev + credit),
    due_date: due,
    lines: input.lines.map((l, i) => {
      const p = presentationOf(l)
      return {
        product_id: l.productId, base_qty: l.trackInventory ? lineBaseQty(l) : 0, name: l.productName, unit: p.name,
        quantity: l.quantity, unit_price: p.price, discount: round2(l.discount + (lineDiscounts[i] ?? 0)), total: round2(lineNet(l) - (lineDiscounts[i] ?? 0)),
      }
    }),
    subtotal: totals.subtotal,
    discount: totals.discount,
    total: totals.total,
    payments: payments.map((p) => ({ method: p.method, amount: p.amount })),
    cash_received: received,
    change: round2(received - cash),
  }
  return { data, receipt }
}

/** Reparte el descuento general entre las líneas (igual que la nube: el redondeo va a la de mayor importe). */
function distribute(lines: CartLine[], gd: number): number[] {
  if (gd <= 0) return lines.map(() => 0)
  const nets = lines.map(lineNet)
  const sum = nets.reduce((a, b) => a + b, 0)
  if (sum <= 0) return lines.map(() => 0)
  const max = nets.indexOf(Math.max(...nets))
  const out = nets.map((v, i) => (i === max ? 0 : round2((gd * v) / sum)))
  out[max] = round2(gd - out.reduce((a, b) => a + b, 0))
  return out
}

function localDate(iso: string, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
}
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Registra la venta en este equipo. Devuelve lo mismo que la venta en línea. */
export async function createOfflineSale(storeId: string, input: CreateSaleInput): Promise<SaleResult> {
  const s = requireSnapshot(storeId)
  if (!s.device.invoice_series) throw new AppError('Este equipo no tiene serie de factura. Un administrador debe asignarla en Usuarios → Equipos autorizados (con internet).')
  if (!actor) throw new AppError('Sesión no válida.')
  const customer = input.customerId ? await offlineCustomer(storeId, input.customerId) : null
  if (input.customerId && !customer) throw new AppError('Cliente no válido o inactivo.')
  const cash = offlineCash(storeId)
  const settings = offlineSettings(storeId)
  if (!cash && settings.require_open_cash_for_sales) {
    throw Object.assign(new AppError('Abra su caja antes de vender.'), { hint: 'CASH_SESSION_REQUIRED' })
  }
  const op = await enqueueSale(storeId, s.device.invoice_series, Number(s.device.last_number) || 0, (invoice) =>
    buildOfflineSale(input, {
      storeId, series: s.device.invoice_series as string, serverLast: Number(s.device.last_number) || 0,
      seller: actor as { userId: string; name: string }, customer, cashSessionId: cash?.session_id ?? null,
      timeZone: s.store.timezone, defaultCreditDays: settings.default_credit_days,
    }, invoice))
  return { sale_id: `local-${op.id}`, invoice_code: op.invoice, total: op.receipt.total, change_amount: op.receipt.change, existing: false }
}

export const isLocalSaleId = (id: string) => id.startsWith('local-')

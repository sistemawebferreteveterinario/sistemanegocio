/**
 * Ticket de una venta hecha sin internet: se arma con lo guardado en la
 * computadora (la venta en la cola y los datos de la tienda descargados).
 * Sirve en la ventana de impresión, que no comparte memoria con la principal.
 */
import { AppError } from '@/lib/errors'
import { getQueuedOp } from './offlineQueue'
import { loadSnapshot } from './offlineData'

export const LOCAL_PREFIX = 'local-'

export async function fetchLocalTicket(id: string) {
  const op = await getQueuedOp(id.slice(LOCAL_PREFIX.length))
  if (!op || op.kind !== 'venta') throw new AppError('No se encontró la venta en esta computadora.')
  const store = await localStoreInfo(op.storeId)
  const r = op.receipt
  const sale = {
    store_id: op.storeId,
    invoice_code: r.invoice_code,
    created_at: r.created_at,
    seller_name: r.seller_name,
    customer_id: r.customer_id,
    customer_name: r.customer_name,
    status: 'completed',
    items: r.lines.map((l, i) => ({
      id: String(i), product_name: l.name, quantity: l.quantity, unit_name: l.unit, unit_symbol: l.unit_symbol ?? null, unit_price: l.unit_price,
      discount_amount: l.discount, line_total: l.total,
    })),
    subtotal: r.subtotal,
    discount_total: r.discount,
    total: r.total,
    payments: r.payments.map((p, i) => ({ id: String(i), method: p.method, amount: p.amount })),
    cash_received: r.cash_received,
    change_amount: r.change,
    credit_amount: r.credit,
    customer_prev_balance: r.prev_balance,
    customer_new_balance: r.new_balance,
    due_date: r.due_date,
    pending: op.status === 'pendiente',
  }
  return { sale, store }
}

/** Datos de la tienda para imprimir, desde la copia guardada en la computadora. */
export async function localStoreInfo(storeId: string) {
  const local = await loadSnapshot()
  if (!local || local.snapshot.store.id !== storeId) throw new AppError('Faltan los datos de la tienda en esta computadora.')
  const st = local.snapshot.store as Record<string, unknown>
  const set = local.snapshot.settings as Record<string, unknown>
  return {
    name: String(st.name ?? ''),
    legal_name: (st.legal_name as string | null) ?? null,
    tax_id: (st.tax_id as string | null) ?? null,
    address: (st.address as string | null) ?? null,
    phone: (st.phone as string | null) ?? null,
    currency_symbol: String(st.currency_symbol ?? 'C$'),
    timezone: String(st.timezone ?? 'America/Managua'),
    ticket_paper_width: String(set.ticket_paper_width ?? '80mm'),
    ticket_header: (set.ticket_header as string | null) ?? null,
    ticket_footer: (set.ticket_footer as string | null) ?? null,
    logoUrl: null as string | null,
  }
}

/** Recibo de un abono hecho sin internet (mismo formato que el de la nube). */
export async function fetchLocalReceipt(id: string) {
  const op = await getQueuedOp(id.slice(LOCAL_PREFIX.length))
  if (!op || op.kind !== 'abono') throw new AppError('No se encontró el abono en esta computadora.')
  const store = await localStoreInfo(op.storeId)
  const r = op.receipt
  const payment = {
    store_id: op.storeId,
    code: r.code,
    created_at: r.created_at,
    cashier: r.seller_name,
    customer: { full_name: r.customer_name, id_number: r.id_number },
    status: 'applied',
    method: r.method,
    reference: r.reference || null,
    amount: r.amount,
    balance_before: r.balance_before,
    balance_after: r.balance_after,
    allocations: r.allocations.map((a, i) => ({ id: String(i), invoice_code: a.invoice_code, amount: a.amount })),
    notes: r.notes || null,
    pending: op.status === 'pendiente',
  }
  return { payment, store }
}

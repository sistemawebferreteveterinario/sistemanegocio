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
  if (!op) throw new AppError('No se encontró la venta en esta computadora.')
  const local = await loadSnapshot()
  if (!local || local.snapshot.store.id !== op.storeId) throw new AppError('Faltan los datos de la tienda en esta computadora.')
  const r = op.receipt
  const st = local.snapshot.store as Record<string, unknown>
  const set = local.snapshot.settings as Record<string, unknown>
  const sale = {
    store_id: op.storeId,
    invoice_code: r.invoice_code,
    created_at: r.created_at,
    seller_name: r.seller_name,
    customer_id: r.customer_id,
    customer_name: r.customer_name,
    status: 'completed',
    items: r.lines.map((l, i) => ({
      id: String(i), product_name: l.name, quantity: l.quantity, unit_name: l.unit, unit_price: l.unit_price,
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
  const store = {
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
  return { sale, store }
}

/**
 * Ticket de venta en ESC/POS: el mismo contenido que la pantalla «Ticket»
 * (TicketPage), armado como texto de impresora térmica.
 */
import { formatDate, formatDateTime, formatMoney, formatQty } from '@/lib/format'
import { ticketUnit } from '@/features/sales/ticketUnit'
import { EscPos, type LogoMode, type Paper, type Raster } from './escpos'

const PAYMENT_LABEL: Record<string, string> = { cash: 'Efectivo', card: 'Tarjeta', transfer: 'Transferencia' }
const n = (v: number | string | null | undefined) => Number(v ?? 0)

export interface TicketStoreData {
  name: string
  legal_name: string | null
  tax_id: string | null
  address: string | null
  phone: string | null
  currency_symbol: string
  timezone: string
  ticket_header: string | null
  ticket_footer: string | null
}

export interface TicketSaleData {
  invoice_code: string
  created_at: string
  seller_name: string
  customer_id: string | null
  customer_name: string | null
  status: string
  items: Array<{ product_name: string; quantity: number | string; unit_name: string; unit_symbol?: string | null; unit_price: number | string; discount_amount: number | string; line_total: number | string }>
  subtotal: number | string
  discount_total: number | string
  total: number | string
  payments: Array<{ method: string; amount: number | string }>
  cash_received: number | string | null
  change_amount: number | string | null
  credit_amount: number | string | null
  customer_prev_balance: number | string | null
  customer_new_balance: number | string | null
  due_date: string | null
}

export interface TicketOptions { paper: Paper; accents: boolean; logo?: Raster | null; logoMode?: LogoMode; openDrawer?: boolean }

export function buildSaleTicket(s: TicketSaleData, st: TicketStoreData, o: TicketOptions): Uint8Array {
  const p = new EscPos(o.paper, o.accents)
  const sym = st.currency_symbol
  const m = (v: number | string | null | undefined) => formatMoney(n(v), sym)
  if (o.openDrawer) p.drawer()

  p.align('center')
  if (o.logo) p.image(o.logo, o.logoMode).feed(1)
  p.bold().size('height').para(st.name).size('none').bold(false)
  if (st.legal_name) p.para(st.legal_name)
  if (st.tax_id) p.para(`RUC: ${st.tax_id}`)
  if (st.address) p.para(st.address)
  if (st.phone) p.para(`Tel: ${st.phone}`)
  if (st.ticket_header) p.feed(1).para(st.ticket_header)
  p.align('left').sep()

  p.text('Factura: ').bold().line(s.invoice_code).bold(false)
  p.para(`Fecha: ${formatDateTime(s.created_at, st.timezone)}`)
  p.para(`Atendió: ${s.seller_name}`)
  p.para(`Cliente: ${s.customer_name ?? 'Consumidor final'}`)
  if (s.status === 'voided') p.align('center').bold().line('*** VENTA ANULADA ***').bold(false).align('left')
  p.sep()
  p.bold().pair('Cant. Unidad x Precio', 'Importe').bold(false).sep()

  for (const i of s.items) {
    const u = ticketUnit({ unit_name: i.unit_name, unit_symbol: i.unit_symbol ?? null })
    p.bold().para(i.product_name + (u.detail ? ` · ${u.detail}` : '')).bold(false)
    p.pair(`${formatQty(i.quantity)} ${u.qtySuffix} x ${m(i.unit_price)}`, m(n(i.quantity) * n(i.unit_price)))
    if (n(i.discount_amount) > 0) {
      p.pair('Descuento', `-${m(i.discount_amount)}`)
      p.bold().pair('Total línea', m(i.line_total)).bold(false)
    }
  }
  p.line(`Artículos: ${s.items.length}`).sep()
  p.pair('Subtotal', m(s.subtotal))
  if (n(s.discount_total) > 0) p.pair('Descuento', `-${m(s.discount_total)}`)
  p.bold().size('height').pair('TOTAL', m(s.total)).size('none').bold(false)
  p.sep()
  for (const pay of s.payments) p.pair(PAYMENT_LABEL[pay.method] ?? pay.method, m(pay.amount))
  if (n(s.cash_received) > 0) p.pair('Recibido', m(s.cash_received))
  if (n(s.change_amount) > 0) p.bold().pair('Vuelto', m(s.change_amount)).bold(false)

  // Estado de cuenta del cliente: siempre que tenga deuda, aunque esta compra sea de contado.
  if (s.customer_id && (n(s.credit_amount) > 0 || n(s.customer_prev_balance) > 0)) {
    if (s.payments.length > 0) p.sep()
    p.align('center').bold().line('ESTADO DE CUENTA DE CRÉDITO').bold(false).align('left')
    p.pair('Debía antes', m(s.customer_prev_balance))
    p.pair('Esta compra al crédito', m(s.credit_amount))
    p.sep('=').bold().pair('DEBE EN TOTAL', m(s.customer_new_balance ?? n(s.customer_prev_balance) + n(s.credit_amount))).bold(false).sep('=')
    if (n(s.credit_amount) > 0 && s.due_date) p.pair('Esta compra vence', formatDate(`${s.due_date}T12:00:00Z`, st.timezone))
    p.align('center').para(`Saldo al ${formatDateTime(s.created_at, st.timezone)}`)
    if (n(s.credit_amount) > 0) p.feed(3).line('______________________').line('Firma del cliente')
    p.align('left')
  }
  if (st.ticket_footer) p.sep().align('center').para(st.ticket_footer)
  p.align('center').feed(1).line('Gracias por su compra')
  return p.cut().bytes()
}

/** Hoja de prueba: muestra el ancho, los acentos y el logo. */
export function buildTestPage(o: TicketOptions & { storeName: string; printer: string }): Uint8Array {
  const p = new EscPos(o.paper, o.accents)
  if (o.openDrawer) p.drawer()
  p.align('center')
  if (o.logo) p.image(o.logo, o.logoMode).feed(1)
  p.bold().size('height').para(o.storeName || 'Sistema POS').size('none').bold(false)
  p.line('PRUEBA DE IMPRESIÓN').sep()
  p.align('left')
  p.line('1234567890'.repeat(Math.ceil(p.cols / 10)).slice(0, p.cols))
  p.para(`La línea de números debe llenar exactamente un renglón (${p.cols} letras).`)
  p.sep()
  p.line('Acentos: á é í ó ú ñ Ñ ü ¿? ¡!')
  p.line('Media libra: ½ lb · 1/4: ¼')
  p.pair('Total de ejemplo', 'C$ 1,234.56')
  p.bold().pair('Negrita', 'C$ 99.00').bold(false)
  p.sep()
  p.para(`Impresora: ${o.printer}`)
  p.para(`Fecha: ${formatDateTime(new Date().toISOString(), 'America/Managua')}`)
  return p.cut().bytes()
}

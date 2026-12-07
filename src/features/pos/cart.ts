/**
 * Lógica del carrito del punto de venta (solo para MOSTRAR y validar en
 * el navegador). El total definitivo, los precios y los costos los calcula
 * PostgreSQL en public.create_sale.
 */
import { exactLineTotal } from '@/lib/amountMath'

export interface PresentationOption {
  id: string
  name: string
  factor: number
  price: number
  allowsFraction: boolean
  isBase: boolean
  /** Abreviatura de la unidad (lb, saco, L) para el ticket sin internet. */
  unitSymbol?: string | null
}

export interface CartLine {
  key: string
  productId: string
  productName: string
  sku: string
  baseSymbol: string
  trackInventory: boolean
  stock: number
  presentations: PresentationOption[]
  presentationId: string
  quantity: number
  discount: number
}

export type PaymentMethod = 'cash' | 'card' | 'transfer'
export interface PaymentInput { method: PaymentMethod; amount: number; reference?: string; bank_account_id?: string | null }

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
export const round4 = (n: number) => Math.round((n + Number.EPSILON) * 1e4) / 1e4

export function presentationOf(line: CartLine): PresentationOption {
  const p = line.presentations.find((x) => x.id === line.presentationId) ?? line.presentations[0]
  if (!p) throw new Error('Línea sin presentación')
  return p
}

export function lineGross(line: CartLine): number {
  return exactLineTotal(line.quantity, presentationOf(line).price)
}

export function lineNet(line: CartLine): number {
  return round2(lineGross(line) - line.discount)
}

export function lineBaseQty(line: CartLine): number {
  return round4(line.quantity * presentationOf(line).factor)
}

export interface CartTotals {
  subtotal: number
  lineDiscounts: number
  globalDiscount: number
  discount: number
  total: number
  discountPercent: number
  items: number
}

export function cartTotals(lines: CartLine[], globalDiscount: number): CartTotals {
  const subtotal = round2(lines.reduce((s, l) => s + lineGross(l), 0))
  const lineDiscounts = round2(lines.reduce((s, l) => s + l.discount, 0))
  const gd = Math.min(Math.max(globalDiscount, 0), round2(subtotal - lineDiscounts))
  const discount = round2(lineDiscounts + gd)
  return {
    subtotal,
    lineDiscounts,
    globalDiscount: gd,
    discount,
    total: round2(subtotal - discount),
    discountPercent: subtotal > 0 ? round2((discount * 100) / subtotal) : 0,
    items: lines.length,
  }
}

/** Unidades base pedidas por producto (suma de todas sus líneas), para advertir existencias. */
export function demandByProduct(lines: CartLine[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const l of lines) m.set(l.productId, round4((m.get(l.productId) ?? 0) + lineBaseQty(l)))
  return m
}

export interface LineIssue { key: string; message: string }

export function validateLines(lines: CartLine[], allowNegativeStock: boolean): LineIssue[] {
  const issues: LineIssue[] = []
  const demand = demandByProduct(lines)
  for (const l of lines) {
    const p = presentationOf(l)
    if (!(l.quantity > 0)) issues.push({ key: l.key, message: 'Cantidad no válida' })
    else if (!p.allowsFraction && !Number.isInteger(l.quantity)) issues.push({ key: l.key, message: `${p.name} no admite fracciones` })
    else if (l.discount < 0 || l.discount > lineGross(l)) issues.push({ key: l.key, message: 'Descuento no válido' })
    else if (l.trackInventory && !allowNegativeStock && (demand.get(l.productId) ?? 0) > l.stock + 1e-9) {
      issues.push({ key: l.key, message: `Existencia insuficiente (${l.stock} ${l.baseSymbol} disponibles)` })
    }
  }
  return issues
}

export interface PaymentSummary {
  paid: number
  cash: number
  credit: number
  change: number
  error: string | null
}

export function paymentSummary(total: number, payments: PaymentInput[], cashReceived: number | null): PaymentSummary {
  const valid = payments.filter((p) => p.amount > 0)
  const paid = round2(valid.reduce((s, p) => s + p.amount, 0))
  const cash = round2(valid.filter((p) => p.method === 'cash').reduce((s, p) => s + p.amount, 0))
  const credit = round2(total - paid)
  const received = cashReceived ?? cash
  const change = cash > 0 ? round2(received - cash) : 0
  let error: string | null = null
  if (paid > total) error = 'Los pagos superan el total. El excedente en efectivo se registra como vuelto en «Efectivo recibido».'
  else if (cash > 0 && received < cash) error = 'El efectivo recibido es menor que el monto en efectivo.'
  return { paid, cash, credit: Math.max(credit, 0), change: Math.max(change, 0), error }
}

/** Formas de cobro que ve el cajero. «Mixto» combina medios; «crédito» admite un abono inicial en efectivo. */
export type PayMode = 'cash' | 'card' | 'transfer' | 'mixed' | 'credit'

export interface PayInputs {
  /** Efectivo recibido del cliente (cobro en efectivo o mixto). Vacío = monto exacto. */
  received: number | null
  cardRef: string
  transferRef: string
  mixedCash: number
  mixedCard: number
  mixedTransfer: number
  /** Abono inicial en efectivo de una venta al crédito. */
  downPayment: number
}

/** Traduce la forma de cobro elegida a la lista de pagos que recibe el servidor. */
export function buildPayments(mode: PayMode, total: number, i: PayInputs): { payments: PaymentInput[]; cashReceived: number | null } {
  switch (mode) {
    case 'cash':
      return { payments: [{ method: 'cash', amount: round2(total) }], cashReceived: i.received ?? round2(total) }
    case 'card':
      return { payments: [{ method: 'card', amount: round2(total), reference: i.cardRef.trim() }], cashReceived: null }
    case 'transfer':
      return { payments: [{ method: 'transfer', amount: round2(total), reference: i.transferRef.trim() }], cashReceived: null }
    case 'mixed': {
      const payments: PaymentInput[] = [
        { method: 'cash', amount: round2(i.mixedCash) },
        { method: 'card', amount: round2(i.mixedCard), reference: i.cardRef.trim() },
        { method: 'transfer', amount: round2(i.mixedTransfer), reference: i.transferRef.trim() },
      ].filter((p) => p.amount > 0) as PaymentInput[]
      return { payments, cashReceived: i.mixedCash > 0 ? (i.received ?? round2(i.mixedCash)) : null }
    }
    case 'credit':
      return i.downPayment > 0
        ? { payments: [{ method: 'cash', amount: round2(i.downPayment) }], cashReceived: round2(i.downPayment) }
        : { payments: [], cashReceived: null }
  }
}

/** Montos sugeridos para «¿con cuánto paga?»: billetes redondos por encima del total. */
export function cashSuggestions(total: number, max = 4): number[] {
  if (!(total > 0)) return []
  const set = new Set<number>()
  for (const step of [10, 50, 100, 200, 500, 1000]) {
    const v = Math.ceil(total / step) * step
    if (v > total + 1e-9) set.add(v)
  }
  return [...set].sort((a, b) => a - b).slice(0, max)
}

/** Textos de lo que la nube marcó para revisión al recibir una venta hecha sin internet. */
type Issue = { code: string } & Record<string, unknown>

export function issueText(i: Issue, currency = 'C$'): string {
  const money = (v: unknown) => `${currency} ${Number(v ?? 0).toFixed(2)}`
  switch (i.code) {
    case 'PRICE_CHANGED': return `«${String(i.product)}»: se cobró a ${money(i.device_price)}; el precio actual es ${money(i.current_price)}.`
    case 'NEGATIVE_STOCK': return `«${String(i.product)}» quedó con existencia negativa (${Number(i.stock)}). Revise el inventario.`
    case 'CREDIT_LIMIT': return `${String(i.customer)} pasó su límite de crédito (límite ${money(i.limit)}, debía ${money(i.previous)}, compró al crédito ${money(i.credit)}).`
    case 'CREDIT_NOT_ALLOWED': return 'Quien vendió no tiene permiso para vender al crédito.'
    case 'CREDIT_BLOCKED': return `El crédito de ${String(i.customer)} estaba bloqueado.`
    case 'CUSTOMER_INACTIVE': return `El cliente ${String(i.customer)} estaba desactivado.`
    case 'PRODUCT_INACTIVE': return `«${String(i.product)}» estaba desactivado.`
    case 'DISCOUNT_NOT_ALLOWED': return `Quien vendió no tiene permiso para descuentos (descuento ${money(i.discount)}).`
    case 'DISCOUNT_LIMIT': return `El descuento (${Number(i.percent)} %) supera el máximo (${Number(i.max)} %).`
    case 'NO_CASH_SESSION': return `No había caja abierta: los ${money(i.cash)} en efectivo no se sumaron a ninguna caja.`
    case 'RENUMBERED': return `El número ${String(i.device_invoice)} ya existía; quedó como ${String(i.invoice)}.`
    case 'ALREADY_ONLINE': return `Esta venta ya había llegado con internet como ${String(i.invoice)}; no se duplicó.`
    case 'CLOCK_AHEAD': return 'La hora de la computadora estaba adelantada; se usó la hora del servidor.'
    case 'OLD_OPERATION': return 'La venta tiene más de 60 días.'
    case 'SELLER_NOT_ALLOWED': return 'Quien vendió ya no tiene permiso para vender.'
    default: return i.code
  }
}

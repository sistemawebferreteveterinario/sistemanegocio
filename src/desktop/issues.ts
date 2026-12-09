/** Textos de lo que la nube marcó para revisión al recibir una operación hecha sin internet. */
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
    case 'NO_CASH_SESSION': return i.cash !== undefined ? `No había caja abierta: los ${money(i.cash)} en efectivo no se sumaron a ninguna caja.` : 'No se encontró la caja en la nube.'
    case 'RENUMBERED': return `El número ${String(i.device_invoice)} ya existía; quedó como ${String(i.invoice)}.`
    case 'ALREADY_ONLINE': return `Esta venta ya había llegado con internet como ${String(i.invoice)}; no se duplicó.`
    case 'CLOCK_AHEAD': return 'La hora de la computadora estaba adelantada; se usó la hora del servidor.'
    case 'OLD_OPERATION': return 'La operación tiene más de 60 días.'
    case 'SELLER_NOT_ALLOWED': return 'Quien vendió ya no tiene permiso para vender.'
    case 'NOT_ALLOWED': return 'La persona no tiene permiso para esta operación; quedó registrada para revisión.'
    case 'CASH_OPEN_NOT_ALLOWED': return 'La caja se abrió sin internet por alguien sin autorización del administrador para ese día.'
    case 'CASH_ALREADY_OPEN': return 'La persona ya tenía una caja abierta en la nube; se usó esa caja.'
    case 'REGISTER_BUSY': return 'Esa caja ya estaba abierta por otra persona: no se abrió otra vez. Lo cobrado en efectivo no se sumó a ninguna caja.'
    case 'ALREADY_CLOSED': return `La caja ya estaba cerrada; el conteo de ${money(i.counted)} quedó solo como registro.`
    case 'CASH_EXPECTED_CHANGED': return `Esta computadora esperaba ${money(i.device_expected)} en caja; la nube calculó ${money(i.expected)} (hubo movimientos en otra computadora).`
    case 'INSUFFICIENT_CASH': return `El egreso (${money(i.amount)}) era mayor que el efectivo en caja (${money(i.available)}).`
    case 'OVERPAYMENT': return `El cliente debía menos: se abonaron ${money(i.applied)} y sobran ${money(i.excess)}${i.method === 'cash' ? ' (quedaron en la caja como ingreso para devolver o aplicar)' : ''}.`
    case 'NO_BALANCE': return `El cliente ya no debía: no se registró el abono de ${money(i.excess)}${i.method === 'cash' ? ' (el efectivo quedó en la caja como ingreso para devolver)' : ''}.`
    default: return i.code
  }
}

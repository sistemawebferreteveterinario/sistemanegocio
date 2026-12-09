import { fetchPosCustomer, fetchPosProduct, type PosCustomer } from '@/features/pos/pos.service'
import { round2, type CartLine } from '@/features/pos/cart'
import { posCartKey } from '@/features/pos/shared'
import { newOpId } from '@/lib/numbers'

interface SaleLike {
  customer_id: string | null
  customer_label: string | null
  discount_total: number | string
  items: Array<{ product_id: string; product_unit_id: string | null; product_name: string; quantity: number | string; discount_amount: number | string }>
}

/**
 * «Volver a vender» una factura anulada: arma el carrito del punto de venta con
 * los mismos productos, cantidades, descuentos y cliente. Se cobra como factura
 * nueva, con los precios de hoy. No se «desanula» nada: la anulada queda igual.
 */
export async function buildResellCart(storeId: string, sale: SaleLike) {
  const skipped: string[] = []
  const lines: CartLine[] = []
  for (const it of sale.items) {
    const p = await fetchPosProduct(storeId, it.product_id)
    const pres = p?.presentations.find((x) => x.id === it.product_unit_id) ?? null
    if (!p || !pres) { skipped.push(it.product_name); continue }
    const quantity = Number(it.quantity)
    const gross = round2(quantity * pres.price)
    const discount = Math.min(Number(it.discount_amount) || 0, gross)
    lines.push({
      key: newOpId(), productId: p.id, productName: p.name, sku: p.sku, baseSymbol: p.baseSymbol, trackInventory: p.trackInventory,
      stock: p.stock, presentations: p.presentations, presentationId: pres.id, quantity, discount,
    })
  }
  const lineDiscounts = sale.items.reduce((a, i) => a + (Number(i.discount_amount) || 0), 0)
  const global = round2(Math.max(Number(sale.discount_total) - lineDiscounts, 0))
  let customer: PosCustomer | null = null
  if (sale.customer_id) customer = await fetchPosCustomer(storeId, sale.customer_id)
  return { lines, customer, walkIn: customer ? '' : sale.customer_label ?? '', globalDiscount: global > 0 ? String(global) : '', skipped }
}

/** Hay productos en el carrito del punto de venta (para no borrarlos sin avisar). */
export function posCartHasLines(storeId: string): boolean {
  try { return ((JSON.parse(sessionStorage.getItem(posCartKey(storeId)) ?? '{}') as { lines?: unknown[] }).lines?.length ?? 0) > 0 } catch { return false }
}

export function savePosCart(storeId: string, c: Awaited<ReturnType<typeof buildResellCart>>) {
  sessionStorage.setItem(posCartKey(storeId), JSON.stringify({ lines: c.lines, customer: c.customer, walkIn: c.walkIn, globalDiscount: c.globalDiscount, opId: newOpId() }))
}

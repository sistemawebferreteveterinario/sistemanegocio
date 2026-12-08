/** Lo que se ha llevado un cliente: líneas de sus facturas y resumen por producto (puro, para pruebas). */
export interface ItemLine {
  sale_id: string
  product_id: string
  product_name: string
  unit_name: string
  quantity: number
  unit_price: number
  line_total: number
}
export interface SaleHead { id: string; invoice_code: string; created_at: string; credit_amount: number; total: number }

export interface ProductSummary {
  key: string
  product_id: string
  product_name: string
  unit_name: string
  quantity: number
  total: number
  invoices: number
  last_at: string
}

export function summarizeItems(sales: SaleHead[], lines: ItemLine[]): ProductSummary[] {
  const when = new Map(sales.map((s) => [s.id, s.created_at]))
  const map = new Map<string, ProductSummary & { saleIds: Set<string> }>()
  for (const l of lines) {
    const at = when.get(l.sale_id)
    if (!at) continue
    const key = `${l.product_id}|${l.unit_name}`
    const cur = map.get(key) ?? { key, product_id: l.product_id, product_name: l.product_name, unit_name: l.unit_name, quantity: 0, total: 0, invoices: 0, last_at: at, saleIds: new Set<string>() }
    cur.quantity = Math.round((cur.quantity + l.quantity) * 1e4) / 1e4
    cur.total = Math.round((cur.total + l.line_total) * 100) / 100
    cur.saleIds.add(l.sale_id)
    cur.invoices = cur.saleIds.size
    if (at > cur.last_at) cur.last_at = at
    map.set(key, cur)
  }
  return [...map.values()]
    .map(({ saleIds: _s, ...rest }) => rest)
    .sort((a, b) => b.total - a.total || a.product_name.localeCompare(b.product_name))
}

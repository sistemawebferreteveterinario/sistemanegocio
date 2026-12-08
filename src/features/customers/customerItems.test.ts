import { describe, expect, it } from 'vitest'
import { summarizeItems } from './customerItems'

const sales = [
  { id: 's1', invoice_code: 'F-1', created_at: '2026-12-01T10:00:00Z', credit_amount: 100, total: 100 },
  { id: 's2', invoice_code: 'F-2', created_at: '2026-12-05T10:00:00Z', credit_amount: 0, total: 50 },
]
const line = (sale_id: string, product_id: string, unit_name: string, quantity: number, line_total: number) =>
  ({ sale_id, product_id, product_name: product_id === 'a' ? 'Concentrado' : 'Jeringa', unit_name, quantity, unit_price: line_total / quantity, line_total })

describe('lo que se ha llevado el cliente', () => {
  it('suma por producto y presentación, cuenta facturas y guarda la última fecha', () => {
    const r = summarizeItems(sales, [
      line('s1', 'a', 'Libra', 10, 180), line('s2', 'a', 'Libra', 2.5, 45), line('s1', 'a', 'Quintal', 1, 1650), line('s2', 'b', 'Unidad', 3, 30),
    ])
    expect(r.map((x) => x.key)).toEqual(['a|Quintal', 'a|Libra', 'b|Unidad'])
    const lb = r.find((x) => x.key === 'a|Libra')!
    expect(lb).toMatchObject({ quantity: 12.5, total: 225, invoices: 2, last_at: '2026-12-05T10:00:00Z' })
  })
  it('ignora líneas de facturas que no están en la lista (p. ej. anuladas)', () => {
    expect(summarizeItems(sales, [line('s9', 'a', 'Libra', 1, 18)])).toEqual([])
  })
})

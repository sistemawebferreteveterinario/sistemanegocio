import { describe, expect, it, vi } from 'vitest'

vi.mock('@/features/pos/pos.service', () => ({
  fetchPosProduct: vi.fn(async (_s: string, id: string) => id === 'gone' ? null : ({
    id, name: 'Producto ' + id, sku: 'S', barcode: null, baseSymbol: 'und', trackInventory: true, stock: 10, categoryName: null, imagePath: null,
    presentations: [{ id: 'pu-' + id, name: 'Unidad', factor: 1, price: 50, allowsFraction: false, isBase: true }],
  })),
  fetchPosCustomer: vi.fn(async () => ({ id: 'cu1', full_name: 'Cliente', phone: null, id_number: null, credit_limit: 0, credit_days: 30, credit_blocked: false, balance: 0 })),
}))
const { buildResellCart } = await import('./resell')

describe('Volver a vender una factura anulada', () => {
  it('copia productos, cantidades, descuentos y cliente; salta lo que ya no existe', async () => {
    const c = await buildResellCart('st', {
      customer_id: 'cu1', customer_label: null, discount_total: 15,
      items: [
        { product_id: 'a', product_unit_id: 'pu-a', product_name: 'A', quantity: 2, discount_amount: 5 },
        { product_id: 'gone', product_unit_id: 'x', product_name: 'Viejo', quantity: 1, discount_amount: 0 },
      ],
    })
    expect(c.lines).toHaveLength(1)
    expect(c.lines[0]).toMatchObject({ productId: 'a', presentationId: 'pu-a', quantity: 2, discount: 5 })
    expect(c.customer?.id).toBe('cu1')
    expect(c.globalDiscount).toBe('10')
    expect(c.skipped).toEqual(['Viejo'])
  })
  it('cliente de paso: conserva el nombre', async () => {
    const c = await buildResellCart('st', { customer_id: null, customer_label: 'Don Pedro', discount_total: 0, items: [{ product_id: 'b', product_unit_id: 'pu-b', product_name: 'B', quantity: 1, discount_amount: 0 }] })
    expect(c.walkIn).toBe('Don Pedro'); expect(c.globalDiscount).toBe('')
  })
})

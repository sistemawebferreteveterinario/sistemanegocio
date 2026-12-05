import { describe, expect, it } from 'vitest'
import { cartTotals, lineBaseQty, paymentSummary, validateLines, type CartLine } from './cart'

const presentations = [
  { id: 'lb', name: 'Libra', factor: 1, price: 18, allowsFraction: true, isBase: true },
  { id: 'qq', name: 'Quintal', factor: 100, price: 1650, allowsFraction: true, isBase: false },
  { id: 'hlb', name: 'Media libra', factor: 0.5, price: 10, allowsFraction: false, isBase: false },
]
const line = (key: string, presentationId: string, quantity: number, discount = 0, stock = 1000): CartLine => ({
  key, productId: 'p1', productName: 'Concentrado', sku: 'P00001', baseSymbol: 'lb', trackInventory: true, stock, presentations, presentationId, quantity, discount,
})

describe('carrito', () => {
  it('suma por presentación: 25 lb + 1 quintal = 2,100', () => {
    const t = cartTotals([line('a', 'lb', 25), line('b', 'qq', 1)], 0)
    expect(t.subtotal).toBe(2100)
    expect(t.total).toBe(2100)
  })
  it('convierte a unidad base para el inventario', () => {
    expect(lineBaseQty(line('a', 'qq', 0.5))).toBe(50)
    expect(lineBaseQty(line('a', 'hlb', 3))).toBe(1.5)
  })
  it('descuentos de línea y general con porcentaje', () => {
    const t = cartTotals([line('a', 'lb', 10, 5)], 13)
    expect(t.discount).toBe(18)
    expect(t.total).toBe(162)
    expect(t.discountPercent).toBe(10)
  })
  it('el descuento general no supera el neto', () => {
    expect(cartTotals([line('a', 'lb', 1)], 100).total).toBe(0)
  })
  it('valida fracciones y existencia acumulada por producto', () => {
    expect(validateLines([line('a', 'hlb', 1.5)], false)[0]?.message).toMatch(/fracciones/)
    const issues = validateLines([line('a', 'qq', 1, 0, 120), line('b', 'lb', 25, 0, 120)], false)
    expect(issues).toHaveLength(2)
    expect(validateLines([line('a', 'qq', 1, 0, 120), line('b', 'lb', 25, 0, 120)], true)).toHaveLength(0)
  })
})

describe('pagos', () => {
  it('contado con vuelto', () => {
    expect(paymentSummary(2100, [{ method: 'cash', amount: 2100 }], 2200)).toEqual({ paid: 2100, cash: 2100, credit: 0, change: 100, error: null })
  })
  it('mixto: efectivo + tarjeta + crédito', () => {
    const s = paymentSummary(300, [{ method: 'cash', amount: 100 }, { method: 'card', amount: 50 }], null)
    expect(s.credit).toBe(150)
    expect(s.change).toBe(0)
  })
  it('errores de pago', () => {
    expect(paymentSummary(100, [{ method: 'card', amount: 150 }], null).error).toMatch(/superan/)
    expect(paymentSummary(100, [{ method: 'cash', amount: 100 }], 50).error).toMatch(/menor/)
  })
})

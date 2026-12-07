import { describe, expect, it } from 'vitest'
import { editLineTotal, editTotal, hasChanges, isoToLocalInput, keptDiscount, lineProblem, localInputToIso, toRpcItems, withinEditWindow, type EditLine } from './editSale'

const line = (o: Partial<EditLine> = {}): EditLine => ({
  key: 'k', sourceItemId: 'src-1', productUnitId: 'pu-1', productName: 'Alimento', sku: 'A1', unitName: 'Saco',
  price: 100, quantity: 2, allowsFraction: false, origQuantity: 2, origDiscount: 0, ...o,
})

describe('editor de ventas', () => {
  it('conserva el descuento original en proporción a la cantidad', () => {
    expect(keptDiscount(line({ origDiscount: 20, quantity: 1 }))).toBe(10)
    expect(keptDiscount(line({ origDiscount: 20, quantity: 5 }))).toBe(20)
    expect(keptDiscount(line({ sourceItemId: null, origDiscount: 20 }))).toBe(0)
    expect(editLineTotal(line({ origDiscount: 20, quantity: 1 }))).toBe(90)
  })

  it('suma el total y arma las líneas para el servidor', () => {
    const lines = [line(), line({ key: 'n', sourceItemId: null, productUnitId: 'pu-2', price: 12.5, quantity: 3 })]
    expect(editTotal(lines)).toBe(237.5)
    expect(toRpcItems(lines)).toEqual([
      { product_unit_id: 'pu-1', quantity: 2, discount_amount: 0, source_item_id: 'src-1' },
      { product_unit_id: 'pu-2', quantity: 3, discount_amount: 0 },
    ])
  })

  it('valida cantidades', () => {
    expect(lineProblem(line({ quantity: 0 }))).toMatch(/Cantidad/)
    expect(lineProblem(line({ quantity: 1.5 }))).toMatch(/fracciones/)
    expect(lineProblem(line({ quantity: 1.5, allowsFraction: true }))).toBeNull()
  })

  it('detecta si hubo cambios', () => {
    expect(hasChanges([line()], 1, false)).toBe(false)
    expect(hasChanges([line({ quantity: 3 })], 1, false)).toBe(true)
    expect(hasChanges([], 1, false)).toBe(true)
    expect(hasChanges([line()], 1, true)).toBe(true)
  })

  it('convierte la fecha de la tienda (Managua, UTC-6) en ambos sentidos', () => {
    expect(isoToLocalInput('2026-12-07T20:30:00Z', 'America/Managua')).toBe('2026-12-07T14:30')
    expect(localInputToIso('2026-12-07T14:30', 'America/Managua')).toBe('2026-12-07T20:30:00.000Z')
    expect(localInputToIso('2026-12-07', 'America/Managua')).toBeNull()
  })

  it('solo permite editar ventas de los últimos 30 días', () => {
    const now = Date.parse('2026-12-31T00:00:00Z')
    expect(withinEditWindow('2026-12-15T00:00:00Z', now)).toBe(true)
    expect(withinEditWindow('2026-11-01T00:00:00Z', now)).toBe(false)
  })
})

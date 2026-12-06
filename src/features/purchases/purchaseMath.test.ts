import { describe, expect, it } from 'vitest'
import { baseUnitCost, costFromInvoiceTotal, costText, lineError, lineTotal, purchaseTotal } from './purchaseMath'

const qq = { quantity: '3', unitCost: '1200', factor: 100, allowsFraction: false }
const lb = { quantity: '50', unitCost: '13', factor: 1, allowsFraction: true }

describe('compras', () => {
  it('importe por línea y total', () => {
    expect(lineTotal(qq)).toBe(3600)
    expect(purchaseTotal([qq, lb])).toBe(4250)
  })
  it('costo por unidad base', () => {
    expect(baseUnitCost(qq)).toBe(12)
    expect(baseUnitCost({ ...lb, unitCost: '10', factor: 3 })).toBe(3.333333)
  })
  it('valida fracciones, decimales y costos', () => {
    expect(lineError(qq)).toBeNull()
    expect(lineError({ ...qq, quantity: '1.5' })).toMatch(/fracciones/)
    expect(lineError({ ...lb, quantity: '0' })).toMatch(/Cantidad/)
    expect(lineError({ ...lb, unitCost: '-1' })).toMatch(/Costo/)
    expect(lineError({ ...lb, unitCost: '1.23456' })).toMatch(/4 decimales/)
  })
  it('acepta coma decimal', () => {
    expect(lineTotal({ ...lb, quantity: '2,5', unitCost: '10' })).toBe(25)
  })
})

describe('compra por total de la factura', () => {
  it('3 sacos por C$ 1,000 → costo 333.3333 y el importe queda en 1,000.00', () => {
    const s = costFromInvoiceTotal('3', '1000')!
    expect(s.exact).toBe(true)
    expect(s.value).toBe(333.3333)
    expect(lineTotal({ quantity: '3', unitCost: costText(s), factor: 1, allowsFraction: false })).toBe(1000)
    expect(lineError({ quantity: '3', unitCost: costText(s), factor: 1, allowsFraction: false })).toBeNull()
  })
  it('acepta coma decimal y rechaza datos incompletos', () => {
    expect(costFromInvoiceTotal('2,5', '100')?.value).toBe(40)
    expect(costFromInvoiceTotal('', '100')).toBeNull()
    expect(costFromInvoiceTotal('2', '0')).toBeNull()
    expect(costFromInvoiceTotal('2', '10.555')).toBeNull()
  })
})

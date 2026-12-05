import { describe, expect, it } from 'vitest'
import { baseUnitCost, lineError, lineTotal, purchaseTotal } from './purchaseMath'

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

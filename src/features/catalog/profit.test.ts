import { describe, expect, it } from 'vitest'
import { profitOf } from './profit'

describe('profitOf', () => {
  it('ganancia y porcentaje sobre el costo', () => {
    expect(profitOf(45, 32)).toEqual({ amount: 13, pct: (13 / 32) * 100 })
  })
  it('sin costo: no hay ganancia', () => {
    expect(profitOf(45, null)).toBeNull()
  })
  it('costo 0: monto sin porcentaje', () => {
    expect(profitOf(10, 0)).toEqual({ amount: 10, pct: null })
  })
  it('pérdida', () => {
    expect(profitOf(30, 32.5)?.amount).toBe(-2.5)
  })
})

import { describe, expect, it } from 'vitest'
import { GROUPS, convert, findGroup, formatAmount, unitName } from './units'

const u = (g: string, id: string) => findGroup(g).units.find((x) => x.id === id)!

describe('Convertidor de medidas', () => {
  it('largo: metros, yardas, varas y centímetros', () => {
    expect(convert(10, u('length', 'm'), u('length', 'yd'))).toBeCloseTo(10.9361, 4)
    expect(convert(1, u('length', 'yd'), u('length', 'm'))).toBeCloseTo(0.9144, 6)
    expect(convert(1, u('length', 'vara'), u('length', 'cm'))).toBeCloseTo(83.59, 6)
    expect(convert(10, u('length', 'm'), u('length', 'vara'))).toBeCloseTo(11.963, 3)
    expect(convert(1, u('length', 'yd'), u('length', 'vara'))).toBeCloseTo(1.0939, 4)
    expect(convert(12, u('length', 'in'), u('length', 'ft'))).toBeCloseTo(1, 9)
    expect(convert(3, u('length', 'ft'), u('length', 'yd'))).toBeCloseTo(1, 9)
  })

  it('peso y líquidos', () => {
    expect(convert(1, u('weight', 'kg'), u('weight', 'lb'))).toBeCloseTo(2.20462, 5)
    expect(convert(1, u('weight', 'qq'), u('weight', 'lb'))).toBeCloseTo(100, 9)
    expect(convert(4, u('weight', 'arroba'), u('weight', 'qq'))).toBeCloseTo(1, 9)
    expect(convert(16, u('weight', 'oz'), u('weight', 'lb'))).toBeCloseTo(1, 9)
    expect(convert(1, u('volume', 'gal'), u('volume', 'l'))).toBeCloseTo(3.78541, 5)
    expect(convert(128, u('volume', 'floz'), u('volume', 'gal'))).toBeCloseTo(1, 9)
    expect(convert(5, u('volume', 'ml'), u('volume', 'cc'))).toBe(5)
  })

  it('ida y vuelta da el mismo número', () => {
    for (const g of GROUPS) for (const a of g.units) for (const b of g.units) {
      expect(convert(convert(7.5, a, b), b, a)).toBeCloseTo(7.5, 9)
    }
  })

  it('nombres y números fáciles de leer', () => {
    expect(unitName(u('length', 'yd'), 1)).toBe('yarda')
    expect(unitName(u('length', 'yd'), 2)).toBe('yardas')
    expect(formatAmount(10.936132983)).toBe('10.936')
    expect(formatAmount(1234.5678)).toBe('1,234.57')
    expect(formatAmount(0.0254)).toBe('0.0254')
    expect(formatAmount(0.000001)).toBe('0.000001')
    expect(formatAmount(20)).toBe('20')
    expect(formatAmount(0)).toBe('0')
  })
})

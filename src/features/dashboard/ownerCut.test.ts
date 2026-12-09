import { describe, expect, it } from 'vitest'
import { ownerCut, ownerCutByDays } from './ownerCut'

describe('parte del dueño', () => {
  it('15 % de la ganancia del día (ejemplo del cliente)', () => {
    expect(ownerCut(1170.22, 15)).toBe(175.53)
  })
  it('sin ganancia o con pérdida no aparta nada; 0 % lo apaga', () => {
    expect(ownerCut(0, 15)).toBe(0)
    expect(ownerCut(-200, 15)).toBe(0)
    expect(ownerCut(null, 15)).toBe(0)
    expect(ownerCut(1000, 0)).toBe(0)
  })
  it('por periodo: suma de cada día (los días con pérdida no restan)', () => {
    expect(ownerCutByDays([{ profit: 1000 }, { profit: -300 }, { profit: 1170.22 }], 15)).toBe(325.53)
  })
})

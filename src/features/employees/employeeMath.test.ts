import { describe, expect, it } from 'vitest'
import { lastDays, netPay, suggestedGross } from './employeeMath'

describe('pago de empleados', () => {
  it('por día: días × pago', () => {
    expect(suggestedGross('day', 300, 2)).toBe(600)
    expect(suggestedGross('day', 300, 0)).toBe(0)
  })
  it('por semana o mes: el pago completo si vino', () => {
    expect(suggestedGross('week', 1800, 5)).toBe(1800)
    expect(suggestedGross('month', 7500, 0)).toBe(0)
  })
  it('se entrega salario − productos − dinero', () => {
    expect(netPay(600, 50, 100)).toBe(450)
    expect(netPay(300, 40.5, 0)).toBe(259.5)
  })
  it('últimos días, sin saltos de mes', () => {
    expect(lastDays('2026-12-02', 3)).toEqual(['2026-12-02', '2026-12-01', '2026-11-30'])
  })
})

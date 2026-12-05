import { describe, expect, it } from 'vitest'
import { formatMoney, formatQty, initials } from './format'

describe('formatos', () => {
  it('formatea córdobas con 2 decimales', () => {
    expect(formatMoney(1840)).toMatch(/^C\$ 1[,.\s]?840[.,]00$/)
    expect(formatMoney('18')).toMatch(/^C\$ 18[.,]00$/)
    expect(formatMoney(-400)).toMatch(/^-C\$ 400[.,]00$/)
    expect(formatMoney(null)).toBe('—')
  })
  it('formatea cantidades sin ceros sobrantes', () => {
    expect(formatQty(9.75)).toMatch(/^9[.,]75$/)
    expect(formatQty(975)).toBe('975')
    expect(formatQty(0.5)).toMatch(/^0[.,]5$/)
  })
  it('obtiene iniciales', () => {
    expect(initials('María José Pérez')).toBe('MP')
    expect(initials('')).toBe('?')
  })
})

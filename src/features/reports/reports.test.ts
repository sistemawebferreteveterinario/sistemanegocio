import { describe, expect, it } from 'vitest'
import { rangeDays, rangeError, rangeFor } from './range'
import { toCsv } from './csv'

describe('rangos de fechas', () => {
  it('rangos rápidos (sábado 5 dic 2026)', () => {
    expect(rangeFor('today', '2026-12-05')).toEqual({ from: '2026-12-05', to: '2026-12-05' })
    expect(rangeFor('yesterday', '2026-12-01')).toEqual({ from: '2026-11-30', to: '2026-11-30' })
    expect(rangeFor('week', '2026-12-05')).toEqual({ from: '2026-11-30', to: '2026-12-05' })
    expect(rangeFor('week', '2026-11-30')).toEqual({ from: '2026-11-30', to: '2026-11-30' })
    expect(rangeFor('month', '2026-12-05')).toEqual({ from: '2026-12-01', to: '2026-12-05' })
    expect(rangeFor('last_month', '2026-03-15')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(rangeFor('last_month', '2027-01-10')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(rangeFor('year', '2026-12-05')).toEqual({ from: '2026-01-01', to: '2026-12-05' })
    expect(rangeFor('last_year', '2026-12-05')).toEqual({ from: '2025-01-01', to: '2025-12-31' })
  })
  it('valida rangos personalizados', () => {
    expect(rangeError('2026-12-05', '2026-12-01')).toMatch(/posterior/)
    expect(rangeError('2020-01-01', '2026-12-01')).toBeNull()
    expect(rangeError('1999-12-31', '2026-12-01')).toMatch(/2000/)
    expect(rangeDays('2026-01-01', '2026-12-31')).toBe(365)
    expect(rangeDays('2026-12-05', '2026-12-05')).toBe(1)
    expect(rangeError('', '2026-12-01')).toMatch(/dos fechas/)
    expect(rangeError('2026-01-01', '2026-12-31')).toBeNull()
  })
})

describe('CSV', () => {
  it('escapa separadores, comillas y fórmulas', () => {
    const csv = toCsv([{ n: 'Sal; "fina"', v: 12.5 }, { n: '=HYPERLINK()', v: -3 }], [
      { header: 'Producto', value: (r) => r.n },
      { header: 'Monto', value: (r) => r.v },
    ])
    expect(csv).toBe('Producto;Monto\r\n"Sal; ""fina""";12.5\r\n\'=HYPERLINK();-3')
  })
})

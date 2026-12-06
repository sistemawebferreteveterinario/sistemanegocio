import { describe, expect, it } from 'vitest'
import { amountShortcut, exactLineTotal, isPoundSymbol, poundsAndOunces, solveForAmount } from './amountMath'

describe('exactLineTotal', () => {
  it('redondea a centavos como PostgreSQL (mitad hacia arriba)', () => {
    expect(exactLineTotal(5.5556, 18)).toBe(100)
    expect(exactLineTotal(0.125, 1)).toBe(0.13)
    expect(exactLineTotal(1.0005, 1.0005)).toBe(1)
    expect(exactLineTotal(3, 0.1)).toBe(0.3)
  })
})

describe('solveForAmount', () => {
  it('C$ 100 de un producto de C$ 18/lb da exacto', () => {
    const s = solveForAmount(100, 18)!
    expect(s.exact).toBe(true)
    expect(s.total).toBe(100)
    expect(exactLineTotal(s.value, 18)).toBe(100)
    expect(s.value).toBe(5.5556)
  })

  it('montos y precios variados siempre cumplen round(cantidad × precio, 2) = monto cuando es exacto', () => {
    for (const price of [0.5, 1, 7.25, 18, 33.33, 99.99, 850, 1250.5, 4999.99]) {
      for (const amount of [0.01, 1, 5, 12.34, 50, 100, 333.33, 1000, 2500.75]) {
        const s = solveForAmount(amount, price)!
        expect(exactLineTotal(s.value, price)).toBe(s.total)
        expect(Math.round(s.value * 1e4) / 1e4).toBe(s.value)
        if (s.exact) expect(s.total).toBe(amount)
      }
    }
  })

  it('si no hay cantidad exacta, devuelve el total más cercano', () => {
    // Precio alto: cada diezmilésima de unidad vale C$ 0.85; C$ 1.00 no se puede exacto.
    const s = solveForAmount(1, 8500)!
    expect(s.exact).toBe(false)
    expect(s.total).toBeCloseTo(0.85, 2)
    expect(exactLineTotal(s.value, 8500)).toBe(s.total)
  })

  it('en compras: total de factura y cantidad → costo unitario', () => {
    const s = solveForAmount(1840, 2)!
    expect(s).toEqual({ value: 920, total: 1840, exact: true })
    const t = solveForAmount(1000, 3)!
    expect(t.exact).toBe(true)
    expect(exactLineTotal(3, t.value)).toBe(1000)
    expect(t.value).toBe(333.3333)
  })

  it('rechaza datos no válidos', () => {
    expect(solveForAmount(0, 18)).toBeNull()
    expect(solveForAmount(100, 0)).toBeNull()
    expect(solveForAmount(-5, 18)).toBeNull()
    expect(solveForAmount(Number.NaN, 18)).toBeNull()
  })
})

describe('libras y onzas', () => {
  it('convierte la parte decimal a onzas', () => {
    expect(poundsAndOunces(3.125)).toBe('3 libras y 2 onzas')
    expect(poundsAndOunces(1)).toBe('1 libra')
    expect(poundsAndOunces(0.5)).toBe('8 onzas')
    expect(poundsAndOunces(5.5556)).toBe('5 libras y 8.9 onzas')
    expect(poundsAndOunces(1.9999)).toBe('2 libras')
    expect(poundsAndOunces(0.0028)).toBe('0.04 onzas')
  })
  it('reconoce el símbolo de libra', () => {
    expect(isPoundSymbol('lb')).toBe(true)
    expect(isPoundSymbol('Libras')).toBe(true)
    expect(isPoundSymbol('kg')).toBe(false)
  })
})

describe('atajo $ en la cantidad', () => {
  it('detecta «$100» y «C$ 50»', () => {
    expect(amountShortcut('$100')).toBe('100')
    expect(amountShortcut('C$ 50')).toBe('50')
    expect(amountShortcut('$')).toBe('')
    expect(amountShortcut('12')).toBeNull()
  })
})

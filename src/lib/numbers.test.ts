import { describe, expect, it } from 'vitest'
import { isValidAmount, parseDecimal } from './numbers'

describe('parseDecimal', () => {
  it('acepta punto y coma decimal', () => {
    expect(parseDecimal('12.5')).toBe(12.5)
    expect(parseDecimal('12,5')).toBe(12.5)
    expect(parseDecimal(' 100 ')).toBe(100)
  })
  it('vacío → null, texto inválido → NaN', () => {
    expect(parseDecimal('')).toBeNull()
    expect(parseDecimal('1e3')).toBeNaN()
    expect(parseDecimal('abc')).toBeNaN()
  })
})

describe('isValidAmount', () => {
  it('valida decimales permitidos', () => {
    expect(isValidAmount(10.25, 2)).toBe(true)
    expect(isValidAmount(10.255, 2)).toBe(false)
    expect(isValidAmount(-1, 2)).toBe(false)
    expect(isValidAmount(null, 2)).toBe(false)
  })
})

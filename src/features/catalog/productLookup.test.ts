import { describe, expect, it } from 'vitest'
import { base64ToFile, isLookupCode, suggestedDescription, suggestedName } from './productLookup'

describe('datos del producto por código', () => {
  it('solo busca códigos EAN/UPC', () => {
    expect(isLookupCode('7441000000035')).toBe(true)
    expect(isLookupCode('12345678')).toBe(true)
    expect(isLookupCode('P00001')).toBe(false)
    expect(isLookupCode('1234567')).toBe(false)
  })
  it('nombre con el contenido si no lo trae', () => {
    expect(suggestedName({ name: 'Ivermectina 1%', quantity: '50 ml' })).toBe('Ivermectina 1% 50 ml')
    expect(suggestedName({ name: 'Ivermectina 1% 50 ML', quantity: '50 ml' })).toBe('Ivermectina 1% 50 ML')
    expect(suggestedName({ name: 'Croquetas', quantity: '' })).toBe('Croquetas')
  })
  it('descripción con la marca', () => {
    expect(suggestedDescription({ description: 'Alimento para perro adulto', brand: 'Dog Chow' })).toBe('Alimento para perro adulto · Marca: Dog Chow')
    expect(suggestedDescription({ description: '', brand: 'Dog Chow' })).toBe('Marca: Dog Chow')
    expect(suggestedDescription({ description: '', brand: '' })).toBe('')
  })
  it('convierte la foto recibida en archivo', () => {
    const f = base64ToFile(btoa('abc'), 'image/jpeg', 'x.jpg')
    expect(f.type).toBe('image/jpeg')
    expect(f.size).toBe(3)
  })
})

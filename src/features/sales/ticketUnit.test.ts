import { describe, expect, it } from 'vitest'
import { ticketUnit } from './ticketUnit'

describe('unidad en el ticket', () => {
  it('abreviada después de la cantidad', () => {
    expect(ticketUnit({ unit_name: 'Libra', unit_symbol: 'lb' })).toEqual({ qtySuffix: 'lb', detail: null })
    expect(ticketUnit({ unit_name: 'Galón', unit_symbol: 'gal' })).toEqual({ qtySuffix: 'gal', detail: null })
    expect(ticketUnit({ unit_name: 'Litro', unit_symbol: 'L' })).toEqual({ qtySuffix: 'L', detail: null })
  })
  it('presentación con contenido: se aclara junto al producto', () => {
    expect(ticketUnit({ unit_name: 'Saco 100 lb', unit_symbol: 'saco' })).toEqual({ qtySuffix: 'saco', detail: 'Saco 100 lb' })
  })
  it('símbolos con número van entre paréntesis (no confundir 1 ½ lb)', () => {
    expect(ticketUnit({ unit_name: 'Media libra', unit_symbol: '½ lb' })).toEqual({ qtySuffix: '(½ lb)', detail: null })
  })
  it('ventas anteriores sin símbolo: el nombre de siempre', () => {
    expect(ticketUnit({ unit_name: 'Libra', unit_symbol: null })).toEqual({ qtySuffix: 'Libra', detail: null })
    expect(ticketUnit({ unit_name: 'Libra' })).toEqual({ qtySuffix: 'Libra', detail: null })
  })
})

import { describe, expect, it } from 'vitest'
import { breakdown, conversionFactor, inPresentation, pricePerBase } from './unitMath'
import { dayStartIso, nextDay, sanitizeSearch, unitCodeFromName, flattenCategories, type CategoryRow } from './catalog.service'

const units = [
  { id: 'lb', ref_unit_id: null, ref_factor: null },
  { id: 'qq', ref_unit_id: 'lb', ref_factor: 100 },
  { id: 'hlb', ref_unit_id: 'lb', ref_factor: 0.5 },
  { id: 'kg', ref_unit_id: null, ref_factor: null },
  { id: 'g', ref_unit_id: 'kg', ref_factor: 0.001 },
  { id: 'saco', ref_unit_id: null, ref_factor: null },
]

describe('conversionFactor', () => {
  it('convierte dentro de la misma cadena', () => {
    expect(conversionFactor(units, 'qq', 'lb')).toBe(100)
    expect(conversionFactor(units, 'lb', 'qq')).toBe(0.01)
    expect(conversionFactor(units, 'hlb', 'qq')).toBe(0.005)
    expect(conversionFactor(units, 'g', 'kg')).toBe(0.001)
  })
  it('no inventa conversiones entre cadenas distintas', () => {
    expect(conversionFactor(units, 'lb', 'kg')).toBeNull()
    expect(conversionFactor(units, 'saco', 'lb')).toBeNull()
  })
  it('misma unidad = 1', () => expect(conversionFactor(units, 'saco', 'saco')).toBe(1))
})

describe('existencias en presentaciones', () => {
  it('975 lb = 9.75 quintales', () => expect(inPresentation(975, 100)).toBe(9.75))
  it('desglose legible', () => {
    expect(breakdown(1130.5, [{ factor: 100, symbol: 'qq' }, { factor: 50, symbol: 'saco' }], 'lb')).toBe('11 qq + 30.5 lb')
    expect(breakdown(200, [{ factor: 100, symbol: 'qq' }], 'lb')).toBe('2 qq')
    expect(breakdown(40, [{ factor: 100, symbol: 'qq' }], 'lb')).toBe('40 lb')
    expect(breakdown(12, [], 'und')).toBe('12 und')
  })
  it('precio por unidad base', () => expect(pricePerBase(1650, 100)).toBe(16.5))
})

describe('utilidades del catálogo', () => {
  it('código de unidad a partir del nombre', () => {
    expect(unitCodeFromName('Media libra')).toBe('media_libra')
    expect(unitCodeFromName('Galón')).toBe('galon')
    expect(unitCodeFromName('25 kg')).toBe('u_25_kg')
  })
  it('limpia la búsqueda de caracteres especiales de PostgREST', () => {
    expect(sanitizeSearch('perro,(adulto)*')).toBe('perro adulto')
    expect(sanitizeSearch('  ivermectina  1%  ')).toBe('ivermectina 1')
  })
  it('inicio del día en la zona horaria de la tienda (Managua UTC−6)', () => {
    expect(dayStartIso('2026-12-05', 'America/Managua')).toBe('2026-12-05T06:00:00.000Z')
    expect(nextDay('2026-12-31')).toBe('2027-01-01')
  })
  it('categorías en orden jerárquico', () => {
    const rows = [
      { id: 'a', parent_id: null, name: 'Alimentos' },
      { id: 'b', parent_id: 'a', name: 'Perro' },
      { id: 'c', parent_id: null, name: 'Ferretería' },
    ] as CategoryRow[]
    expect(flattenCategories(rows).map((c) => c.label)).toEqual(['Alimentos', 'Alimentos › Perro', 'Ferretería'])
  })
})

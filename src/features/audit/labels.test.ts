import { describe, expect, it } from 'vitest'
import { actionLabel, detailRows, entityLink } from './labels'

describe('bitácora', () => {
  it('describe acciones en lenguaje sencillo', () => {
    expect(actionLabel('sale.void', 'sales')).toBe('Anuló una venta')
    expect(actionLabel('update', 'business_settings')).toBe('Modificó configuración')
    expect(actionLabel('insert', 'customers')).toBe('Creó un registro en clientes')
  })
  it('muestra cambios antes/después y oculta campos técnicos', () => {
    expect(detailRows({ phone: { old: '1', new: '2' }, updated_at: 'x', active: true })).toEqual([
      { field: 'Teléfono', before: '1', after: '2' },
      { field: 'Activo', after: 'Sí' },
    ])
  })
  it('enlaza documentos con pantalla propia', () => {
    expect(entityLink('sales', 'abc')).toBe('/ventas/abc')
    expect(entityLink('roles', 'abc')).toBeNull()
  })
})

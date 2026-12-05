import { describe, expect, it } from 'vitest'
import { PERMISSIONS, isPermission, satisfies } from './permissions'

describe('permisos', () => {
  const seller = new Set(['dashboard.view', 'products.view', 'sales.create', 'customers.view', 'payments.create'])
  it('evalúa un permiso simple', () => {
    expect(satisfies(seller, 'sales.create')).toBe(true)
    expect(satisfies(seller, 'users.manage')).toBe(false)
  })
  it('evalúa anyOf', () => {
    expect(satisfies(seller, { anyOf: ['sales.view_all', 'sales.create'] })).toBe(true)
    expect(satisfies(seller, { anyOf: ['reports.view', 'audit.view'] })).toBe(false)
  })
  it('sin requisito = permitido', () => {
    expect(satisfies(seller, undefined)).toBe(true)
  })
  it('valida códigos conocidos', () => {
    expect(isPermission('credit.override_limit')).toBe(true)
    expect(isPermission('hackear.todo')).toBe(false)
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length)
  })
})

import { describe, expect, it } from 'vitest'
import { ADMIN_ONLY, AREAS, TEMPLATES, areasOf, matchTemplate, pinProblem, toggle } from './access'

// Catálogo de permisos de la base de datos (migraciones).
const CATALOG = ['dashboard.view', 'products.view', 'products.manage', 'products.view_cost', 'units.manage', 'inventory.view', 'inventory.adjust',
  'sales.create', 'sales.view_all', 'sales.discount', 'sales.discount_override', 'sales.void', 'sales.edit', 'sales.edit_date', 'offline.review',
  'customers.view', 'customers.view_items', 'customers.manage', 'credit.sell', 'credit.manage', 'credit.override_limit', 'payments.create', 'payments.void',
  'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.manage', 'cash.operate', 'cash.manage', 'banks.view', 'banks.manage',
  'reports.view', 'audit.view', 'employees.manage', 'employees.self', 'owner.takes', 'users.manage', 'settings.manage']

const area = (k: string) => AREAS.find((a) => a.key === k)!

describe('permisos por lugar', () => {
  it('cubre todo el catálogo una sola vez', () => {
    const codes = AREAS.flatMap((a) => [a.enter.code, ...a.actions.map((x) => x.code)])
    expect(new Set(codes).size).toBe(codes.length)
    expect([...codes, ...ADMIN_ONLY].sort()).toEqual([...CATALOG].sort())
  })
  it('las plantillas solo usan permisos existentes y no gestionan usuarios', () => {
    for (const t of TEMPLATES) {
      expect(t.permissions.every((p) => CATALOG.includes(p))).toBe(true)
      expect(t.permissions).not.toContain('users.manage')
    }
  })
  it('quitar «entrar» quita también lo de adentro', () => {
    const s = toggle(new Set(['products.view', 'products.manage', 'sales.create']), area('products'), 'products.view', false)
    expect([...s]).toEqual(['sales.create'])
  })
  it('marcar una acción marca «entrar»', () => {
    expect(toggle(new Set(), area('inventory'), 'inventory.adjust', true).has('inventory.view')).toBe(true)
    expect(toggle(new Set(), area('purchases'), 'suppliers.manage', true)).toEqual(new Set(['suppliers.manage', 'suppliers.view']))
  })
  it('editar ventas no obliga a ver las ventas de todos', () => {
    expect(toggle(new Set(['sales.create']), area('sales'), 'sales.edit', true)).toEqual(new Set(['sales.create', 'sales.edit']))
  })
  it('resumen de lugares y plantilla reconocida', () => {
    expect(areasOf(['sales.create', 'cash.operate'])).toEqual(['Punto de venta', 'Caja'])
    expect(matchTemplate(new Set(TEMPLATES[0]!.permissions))).toBe('cashier')
    expect(matchTemplate(new Set(['sales.create']))).toBeNull()
  })
  it('códigos: 4 números y no obvios', () => {
    expect(pinProblem('2580')).toBeNull()
    expect(pinProblem('123')).toMatch(/4 números/)
    expect(pinProblem('12a4')).toMatch(/4 números/)
    expect(pinProblem('7777')).toMatch(/repita/)
    expect(pinProblem('1234')).toMatch(/seguidos/)
    expect(pinProblem('4321')).toMatch(/seguidos/)
  })
})

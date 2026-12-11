/** Códigos de permiso (deben coincidir con public.permissions). */
export const PERMISSIONS = [
  'dashboard.view',
  'products.view',
  'products.manage',
  'products.view_cost',
  'units.manage',
  'inventory.view',
  'inventory.adjust',
  'sales.create',
  'sales.view_all',
  'sales.discount',
  'sales.discount_override',
  'sales.void',
  'sales.edit',
  'sales.edit_date',
  'offline.review',
  'customers.view',
  'customers.manage',
  'customers.view_items',
  'credit.sell',
  'credit.manage',
  'credit.override_limit',
  'payments.create',
  'payments.void',
  'suppliers.view',
  'suppliers.manage',
  'purchases.view',
  'purchases.manage',
  'cash.operate',
  'cash.manage',
  'banks.view',
  'banks.manage',
  'reports.view',
  'audit.view',
  'employees.manage',
  'employees.self',
  'owner.takes',
  'users.manage',
  'settings.manage',
] as const

export type Permission = (typeof PERMISSIONS)[number]

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value)
}

/** Requisito de acceso: un permiso, o cualquiera de una lista. */
export type PermissionRequirement = Permission | { anyOf: Permission[] }

export function satisfies(granted: ReadonlySet<string>, req: PermissionRequirement | undefined): boolean {
  if (!req) return true
  if (typeof req === 'string') return granted.has(req)
  return req.anyOf.some((p) => granted.has(p))
}

/**
 * Permisos agrupados por «lugar» del sistema, en palabras simples.
 * El primer permiso de cada lugar es «Puede entrar»; los demás son lo que
 * puede hacer adentro. La verificación real la hace la base de datos.
 */
export interface AccessArea {
  key: string
  title: string
  enter: { code: string; label: string }
  actions: Array<{ code: string; label: string }>
}

export const AREAS: AccessArea[] = [
  { key: 'panel', title: 'Panel principal', enter: { code: 'dashboard.view', label: 'Ver el resumen del día' }, actions: [] },
  {
    key: 'pos', title: 'Punto de venta', enter: { code: 'sales.create', label: 'Vender y ver sus propias ventas' },
    actions: [
      { code: 'sales.discount', label: 'Hacer descuentos (hasta el máximo)' },
      { code: 'sales.discount_override', label: 'Autorizar descuentos mayores al máximo' },
    ],
  },
  {
    key: 'sales', title: 'Ventas e historial', enter: { code: 'sales.view_all', label: 'Ver las ventas de todos' },
    actions: [
      { code: 'sales.edit', label: 'Editar ventas (agregar o quitar productos)' },
      { code: 'sales.edit_date', label: 'Cambiar la fecha de una venta' },
      { code: 'sales.void', label: 'Anular ventas' },
      { code: 'offline.review', label: 'Revisar lo hecho sin internet (programa de escritorio)' },
    ],
  },
  {
    key: 'products', title: 'Productos', enter: { code: 'products.view', label: 'Ver productos, precios y existencias' },
    actions: [
      { code: 'products.manage', label: 'Crear y editar productos y precios' },
      { code: 'products.view_cost', label: 'Ver costos y ganancias' },
      { code: 'units.manage', label: 'Configurar unidades de medida' },
    ],
  },
  {
    key: 'inventory', title: 'Inventario', enter: { code: 'inventory.view', label: 'Ver movimientos (kardex)' },
    actions: [{ code: 'inventory.adjust', label: 'Hacer ajustes, entradas y salidas' }],
  },
  {
    key: 'customers', title: 'Clientes y créditos', enter: { code: 'customers.view', label: 'Ver clientes y estados de cuenta' },
    actions: [
      { code: 'customers.view_items', label: 'Ver los productos que llevaron (todas sus facturas; no ve ganancias ni costos)' },
      { code: 'customers.manage', label: 'Crear y editar clientes' },
      { code: 'credit.sell', label: 'Vender al crédito' },
      { code: 'payments.create', label: 'Registrar abonos' },
      { code: 'payments.void', label: 'Anular abonos' },
      { code: 'credit.manage', label: 'Cambiar límites y bloquear créditos' },
      { code: 'credit.override_limit', label: 'Autorizar ventas sobre el límite' },
    ],
  },
  {
    key: 'purchases', title: 'Compras y proveedores', enter: { code: 'purchases.view', label: 'Ver compras' },
    actions: [
      { code: 'purchases.manage', label: 'Registrar y anular compras' },
      { code: 'suppliers.view', label: 'Ver proveedores' },
      { code: 'suppliers.manage', label: 'Crear y editar proveedores' },
    ],
  },
  {
    key: 'cash', title: 'Caja', enter: { code: 'cash.operate', label: 'Abrir y cerrar su propia caja' },
    actions: [{ code: 'cash.manage', label: 'Ver todas las cajas y cierres' }],
  },
  {
    key: 'banks', title: 'Bancos', enter: { code: 'banks.view', label: 'Ver cuentas y movimientos' },
    actions: [{ code: 'banks.manage', label: 'Registrar depósitos, retiros y cuentas' }],
  },
  { key: 'employees', title: 'Empleados', enter: { code: 'employees.manage', label: 'Asistencia, lo que llevan y sus pagos' }, actions: [] },
  { key: 'employee_self', title: 'Lo que yo llevo (empleado)', enter: { code: 'employees.self', label: 'Anotar lo que él mismo lleva (producto o dinero). No puede borrarlo ni ve a los demás.' }, actions: [] },
  { key: 'reports', title: 'Reportes', enter: { code: 'reports.view', label: 'Ver reportes' }, actions: [] },
  { key: 'audit', title: 'Bitácora', enter: { code: 'audit.view', label: 'Ver quién hizo qué' }, actions: [] },
  { key: 'settings', title: 'Configuración', enter: { code: 'settings.manage', label: 'Cambiar datos del negocio y parámetros' }, actions: [] },
]

/** Lo que solo tiene un administrador (no se marca a mano). */
export const ADMIN_ONLY = ['users.manage', 'owner.takes']

export const TEMPLATES: Array<{ key: string; label: string; description: string; permissions: string[] }> = [
  {
    key: 'cashier', label: 'Cajero', description: 'Vende, cobra y recibe abonos',
    permissions: ['dashboard.view', 'sales.create', 'sales.discount', 'products.view', 'customers.view', 'credit.sell', 'payments.create', 'cash.operate'],
  },
  {
    key: 'warehouse', label: 'Bodeguero', description: 'Productos, inventario y compras',
    permissions: ['dashboard.view', 'products.view', 'products.manage', 'units.manage', 'inventory.view', 'inventory.adjust', 'purchases.view', 'purchases.manage', 'suppliers.view', 'suppliers.manage'],
  },
  {
    key: 'supervisor', label: 'Supervisor', description: 'Todo lo del cajero, más editar, anular y reportes',
    permissions: ['dashboard.view', 'sales.create', 'sales.discount', 'sales.discount_override', 'sales.view_all', 'sales.edit', 'sales.void',
      'products.view', 'products.view_cost', 'inventory.view', 'customers.view', 'customers.view_items', 'customers.manage', 'credit.sell', 'payments.create', 'payments.void',
      'credit.manage', 'credit.override_limit', 'cash.operate', 'cash.manage', 'reports.view', 'offline.review'],
  },
]

/** Marcar/desmarcar respetando: sin «entrar» no hay acciones; una acción marca «entrar». */
export function toggle(perms: Set<string>, area: AccessArea, code: string, on: boolean): Set<string> {
  const next = new Set(perms)
  if (code === area.enter.code) {
    if (on) next.add(code)
    else { next.delete(code); area.actions.forEach((a) => next.delete(a.code)) }
  } else if (on) {
    next.add(code)
    if (area.key !== 'sales' && area.key !== 'purchases') next.add(area.enter.code)
    if (area.key === 'purchases' && code !== 'suppliers.view' && code !== 'suppliers.manage') next.add(area.enter.code)
    if (code === 'suppliers.manage') next.add('suppliers.view')
  } else {
    next.delete(code)
  }
  return next
}

/** Lugares a los que puede entrar (para el resumen de la tarjeta). */
export function areasOf(perms: string[]): string[] {
  const s = new Set(perms)
  return AREAS.filter((a) => s.has(a.enter.code) || a.actions.some((x) => s.has(x.code))).map((a) => a.title)
}

export function matchTemplate(perms: Set<string>): string | null {
  for (const t of TEMPLATES) {
    if (t.permissions.length === perms.size && t.permissions.every((p) => perms.has(p))) return t.key
  }
  return null
}

const WEAK = new Set(['0123', '1234', '2345', '3456', '4567', '5678', '6789', '9876', '8765', '7654', '6543', '5432', '4321', '3210'])
/** La misma regla que la base de datos, para avisar antes de enviar. */
export function pinProblem(pin: string): string | null {
  if (!/^\d{4}$/.test(pin)) return 'El código debe tener exactamente 4 números'
  if (/^(\d)\1{3}$/.test(pin)) return 'No repita el mismo número (ej. 1111)'
  if (WEAK.has(pin)) return 'No use números seguidos (ej. 1234)'
  return null
}

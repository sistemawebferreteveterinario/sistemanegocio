/** Textos en lenguaje sencillo para la bitácora. */
export const ENTITY_LABEL: Record<string, string> = {
  sales: 'Ventas',
  purchases: 'Compras',
  customer_payments: 'Abonos',
  cash_sessions: 'Caja',
  cash_movements: 'Ingresos y egresos de caja',
  products: 'Productos',
  product_units: 'Presentaciones y precios',
  categories: 'Categorías',
  units: 'Unidades de medida',
  customers: 'Clientes',
  suppliers: 'Proveedores',
  cash_registers: 'Cajas registradoras',
  bank_accounts: 'Cuentas bancarias',
  bank_movements: 'Movimientos bancarios',
  stores: 'Datos del negocio',
  business_settings: 'Configuración',
  roles: 'Roles',
  role_permissions: 'Permisos de roles',
  store_members: 'Usuarios',
  offline_ops: 'Hecho sin internet',
}

const ACTION_LABEL: Record<string, string> = {
  'sale.create': 'Registró una venta',
  'sale.void': 'Anuló una venta',
  'purchase.create': 'Registró una compra',
  'purchase.void': 'Anuló una compra',
  'payment.create': 'Registró un abono',
  'payment.void': 'Anuló un abono',
  'cash.open': 'Abrió caja',
  'cash.close': 'Cerró caja',
  'cash.income': 'Metió dinero a la caja',
  'cash.return': 'Devolvió a la caja un retiro hecho por error',
  'cash.expense': 'Sacó dinero de la caja',
  'employee.save': 'Guardó un empleado',
  'employee.product': 'Empleado llevó producto',
  'employee.cash': 'Empleado sacó dinero',
  'employee.product_void': 'Anuló producto de empleado',
  'employee.cash_void': 'Devolvió dinero de un empleado',
  'employee.pay': 'Pagó a un empleado',
  'owner.take': 'El dueño anotó lo que se llevó',
  'owner.take_void': 'Anuló algo que se llevó el dueño',
  'owner.pay': 'El dueño abonó de la ganancia',
  'owner.pay_void': 'Anuló un abono del dueño',
  'inventory.adjust': 'Ajustó inventario',
  'product.create': 'Creó un producto',
  'product.cost': 'Cambió el costo de un producto',
  'product.delete': 'Eliminó un producto',
  'product.base_unit_change': 'Cambió la unidad base de un producto',
  'product_unit.delete': 'Eliminó una presentación',
  'member.profile': 'Cambió el nombre o teléfono de un usuario',
  'bank.deposit': 'Registró un depósito bancario',
  'bank.interest': 'Registró intereses bancarios',
  'bank.withdrawal': 'Registró un retiro bancario',
  'bank.fee': 'Registró una comisión bancaria',
  'bank.cash_deposit': 'Depositó efectivo de la caja al banco',
  'offline.reviewed': 'Revisó algo hecho sin internet',
  'offline.rejected': 'La nube rechazó algo hecho sin internet',
  'sale.offline_rejected': 'La nube rechazó una venta hecha sin internet',
}

/** «insert/update/delete» de tablas se describen con la entidad. */
export function actionLabel(action: string, entity: string): string {
  if (ACTION_LABEL[action]) return ACTION_LABEL[action]!
  const what = (ENTITY_LABEL[entity] ?? entity).toLowerCase()
  if (action === 'insert') return `Creó un registro en ${what}`
  if (action === 'update') return `Modificó ${what}`
  if (action === 'delete') return `Eliminó un registro de ${what}`
  return action
}

/** Enlace al documento afectado, si existe una pantalla para verlo. */
export function entityLink(entity: string, id: string | null): string | null {
  if (!id) return null
  switch (entity) {
    case 'sales': return `/ventas/${id}`
    case 'purchases': return `/compras/${id}`
    case 'products': return `/productos/${id}`
    case 'customers': return `/clientes/${id}`
    case 'cash_sessions': return `/caja/${id}`
    case 'offline_ops': return '/revision-sin-internet'
    default: return null
  }
}

const FIELD_LABEL: Record<string, string> = {
  name: 'Nombre', full_name: 'Nombre', phone: 'Teléfono', email: 'Correo', address: 'Dirección', tax_id: 'RUC', legal_name: 'Razón social',
  active: 'Activo', price: 'Precio', min_stock: 'Existencia mínima', credit_limit: 'Límite de crédito', credit_days: 'Días de crédito',
  credit_blocked: 'Crédito bloqueado', total: 'Total', number: 'Número', amount: 'Monto', reason: 'Motivo', role_id: 'Rol',
  max_discount_percent: 'Descuento máximo (%)', allow_negative_stock: 'Vender sin existencia', ticket_footer: 'Pie del ticket',
  ticket_header: 'Encabezado del ticket', ticket_paper_width: 'Ancho del papel', ticket_show_logo: 'Logo en el ticket',
  require_open_cash_for_sales: 'Exigir caja abierta', session_idle_minutes: 'Cierre de sesión por inactividad (min)',
  invoice_prefix: 'Prefijo de factura', default_credit_limit: 'Límite de crédito por defecto', default_credit_days: 'Días de crédito por defecto',
  timezone: 'Zona horaria', logo_path: 'Logo', paid_from_cash: 'Pagada con caja', supplier_id: 'Proveedor', counted: 'Contado', difference: 'Diferencia',
}
export const fieldLabel = (k: string) => FIELD_LABEL[k] ?? k.replace(/_/g, ' ')

/** Convierte un valor del detalle a texto legible. */
export function valueText(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—'
  if (typeof v === 'boolean') return v ? 'Sí' : 'No'
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/** Detalle de un cambio: { campo: { old, new } } o un objeto plano. */
export function detailRows(details: Record<string, unknown>): Array<{ field: string; before?: string; after: string }> {
  const skip = new Set(['id', 'store_id', 'created_at', 'created_by', 'updated_at', 'updated_by'])
  return Object.entries(details)
    .filter(([k]) => !skip.has(k))
    .map(([k, v]) => {
      if (v && typeof v === 'object' && !Array.isArray(v) && 'new' in v && 'old' in v) {
        const d = v as { old: unknown; new: unknown }
        return { field: fieldLabel(k), before: valueText(d.old), after: valueText(d.new) }
      }
      return { field: fieldLabel(k), after: valueText(v) }
    })
}

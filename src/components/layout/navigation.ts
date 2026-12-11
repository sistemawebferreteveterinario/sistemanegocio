import {
  BarChart3, Boxes, Building2, ClipboardCheck, ClipboardList, Landmark, CreditCard, LayoutDashboard, Package, ScrollText,
  Settings, ShoppingCart, Truck, Users, UserCog, Wallet, Contact, Crown, HandCoins, type LucideIcon,
} from 'lucide-react'
import type { PermissionRequirement } from '@/features/auth/permissions'

export interface NavItem {
  label: string
  to: string
  icon: LucideIcon
  need?: PermissionRequirement
  /** Muestra un contador (p. ej. lo que queda por revisar). */
  badge?: 'offlineReview'
  /** Fase de desarrollo en la que se habilita. Los módulos aún no construidos se muestran deshabilitados. */
  availableInPhase?: number
}
export interface NavSection { title: string; items: NavItem[] }

/** Fase actualmente desplegada. Ítems con availableInPhase mayor se muestran como "Próximamente". */
export const CURRENT_PHASE = 6

export const NAVIGATION: NavSection[] = [
  {
    title: 'Operación',
    items: [
      { label: 'Panel', to: '/', icon: LayoutDashboard, need: 'dashboard.view' },
      { label: 'Vender (punto de venta)', to: '/pos', icon: ShoppingCart, need: 'sales.create', availableInPhase: 3 },
      { label: 'Ventas', to: '/ventas', icon: ClipboardList, need: { anyOf: ['sales.create', 'sales.view_all'] }, availableInPhase: 3 },
      { label: 'Caja', to: '/caja', icon: Wallet, need: { anyOf: ['cash.operate', 'cash.manage'] }, availableInPhase: 5 },
      { label: 'Bancos', to: '/bancos', icon: Landmark, need: 'banks.view' },
      { label: 'Lo que llevo', to: '/lo-que-llevo', icon: HandCoins, need: 'employees.self' },
    ],
  },
  {
    title: 'Catálogo',
    items: [
      { label: 'Productos', to: '/productos', icon: Package, need: 'products.view', availableInPhase: 2 },
      { label: 'Inventario', to: '/inventario', icon: Boxes, need: { anyOf: ['products.view', 'inventory.view'] }, availableInPhase: 2 },
      { label: 'Compras', to: '/compras', icon: Truck, need: 'purchases.view', availableInPhase: 5 },
      { label: 'Proveedores', to: '/proveedores', icon: Building2, need: 'suppliers.view', availableInPhase: 5 },
    ],
  },
  {
    title: 'Clientes',
    items: [
      { label: 'Clientes', to: '/clientes', icon: Users, need: 'customers.view', availableInPhase: 4 },
      { label: 'Créditos y abonos', to: '/creditos', icon: CreditCard, need: 'customers.view', availableInPhase: 4 },
    ],
  },
  {
    title: 'Administración',
    items: [
      { label: 'Reportes', to: '/reportes', icon: BarChart3, need: 'reports.view', availableInPhase: 6 },
      { label: 'Auditoría', to: '/auditoria', icon: ScrollText, need: 'audit.view', availableInPhase: 6 },
      { label: 'Revisión sin internet', to: '/revision-sin-internet', icon: ClipboardCheck, need: { anyOf: ['offline.review', 'audit.view'] }, badge: 'offlineReview' },
      { label: 'Empleados', to: '/empleados', icon: Contact, need: 'employees.manage' },
      { label: 'Lo del dueño', to: '/lo-del-dueno', icon: Crown, need: 'owner.takes' },
      { label: 'Usuarios', to: '/usuarios', icon: UserCog, need: 'users.manage' },
      { label: 'Configuración', to: '/configuracion', icon: Settings, need: 'settings.manage', availableInPhase: 6 },
    ],
  },
]

export function isAvailable(item: NavItem): boolean {
  return (item.availableInPhase ?? 1) <= CURRENT_PHASE
}

import { openAppWindow } from '@/desktop/openWindow'
import type { CashMovement } from './cash.service'

export const openCashReport = (id: string) => openAppWindow(`cierre/${id}?imprimir=1`, 'Cierre de caja')

export function refLink(m: CashMovement): string | null {
  if (!m.reference_id) return null
  if (m.reference_type === 'sale') return `/ventas/${m.reference_id}`
  if (m.reference_type === 'purchase') return `/compras/${m.reference_id}`
  return null
}

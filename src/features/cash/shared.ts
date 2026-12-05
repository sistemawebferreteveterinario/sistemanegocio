import type { CashMovement } from './cash.service'

export const openCashReport = (id: string) =>
  window.open(`${import.meta.env.BASE_URL}cierre/${id}?imprimir=1`, '_blank', 'noopener,width=440,height=760')

export function refLink(m: CashMovement): string | null {
  if (!m.reference_id) return null
  if (m.reference_type === 'sale') return `/ventas/${m.reference_id}`
  if (m.reference_type === 'purchase') return `/compras/${m.reference_id}`
  return null
}

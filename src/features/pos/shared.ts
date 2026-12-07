import { openAppWindow } from '@/desktop/openWindow'

export const cashKey = (storeId: string) => ['my-cash-session', storeId] as const

/** Abre el ticket imprimible de una venta en una ventana aparte. */
export function openTicket(saleId: string, print = true) {
  openAppWindow(`ticket/${saleId}${print ? '?imprimir=1' : ''}`, 'Ticket de venta')
}

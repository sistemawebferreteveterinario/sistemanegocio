export const cashKey = (storeId: string) => ['my-cash-session', storeId] as const

/** Abre el ticket imprimible de una venta en una ventana aparte. */
export function openTicket(saleId: string, print = true) {
  window.open(`${import.meta.env.BASE_URL}ticket/${saleId}${print ? '?imprimir=1' : ''}`, '_blank', 'noopener,width=440,height=760')
}

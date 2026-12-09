import { openAppWindow } from '@/desktop/openWindow'
import { directPrintReady, printSaleTicket } from '@/desktop/directPrint'
import type { ToastApi } from '@/components/ui/toastContext'
import { toUserMessage } from '@/lib/errors'

/** Carrito del punto de venta guardado en la pestaña. */
export const posCartKey = (storeId: string) => `pos-cart:${storeId}`

export const cashKey = (storeId: string) => ['my-cash-session', storeId] as const

const ticketWindow = (saleId: string, print: boolean) => openAppWindow(`ticket/${saleId}${print ? '?imprimir=1' : ''}`, 'Ticket de venta')

/**
 * Imprime el ticket de una venta. En el programa de escritorio con impresora de
 * tickets elegida, va directo a la impresora; si falla (apagada, sin papel…) o en
 * la web, se abre el ticket en su ventana para imprimir de la forma normal.
 */
export function openTicket(saleId: string, print = true, notify?: ToastApi, opts: { openDrawer?: boolean } = {}) {
  if (print && directPrintReady()) {
    void printSaleTicket(saleId, opts).then(
      () => notify?.success('Ticket enviado a la impresora.'),
      (e) => { notify?.error(`${toUserMessage(e)} Se abre el ticket para imprimirlo de la forma normal.`); ticketWindow(saleId, true) },
    )
    return
  }
  ticketWindow(saleId, print)
}

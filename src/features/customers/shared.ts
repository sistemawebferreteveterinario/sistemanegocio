const open = (path: string) => window.open(`${import.meta.env.BASE_URL}${path}`, '_blank', 'noopener,width=440,height=760')

/** Recibo de abono imprimible. */
export const openReceipt = (paymentId: string, print = true) => open(`recibo/${paymentId}${print ? '?imprimir=1' : ''}`)

/** Estado de cuenta imprimible. */
export const openStatement = (customerId: string, from: string, to: string) =>
  open(`estado-cuenta/${customerId}?${new URLSearchParams({ desde: from, hasta: to, imprimir: '1' })}`)

/** Fecha local (YYYY-MM-DD) en la zona horaria del establecimiento. */
export function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}
export const monthStart = (timeZone: string) => `${todayIn(timeZone).slice(0, 8)}01`

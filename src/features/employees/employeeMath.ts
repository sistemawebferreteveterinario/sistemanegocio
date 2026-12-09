/** Cálculos del pago de un empleado (puros, para pruebas). */
export type PayPeriod = 'day' | 'week' | 'month'

export const PERIOD_LABEL: Record<PayPeriod, string> = { day: 'por día', week: 'por semana', month: 'por mes' }

const r2 = (n: number) => Math.round(n * 100) / 100

/** Salario sugerido: por día = días que vino × pago; por semana o mes = el pago (si vino al menos un día). */
export function suggestedGross(period: PayPeriod, amount: number, days: number): number {
  if (days <= 0) return 0
  return period === 'day' ? r2(amount * days) : r2(amount)
}

/** Lo que se le entrega: salario − productos − dinero que ya sacó. */
export function netPay(gross: number, products: number, cash: number): number {
  return r2(gross - products - cash)
}

/** Los últimos n días (AAAA-MM-DD), del más reciente al más antiguo. */
export function lastDays(today: string, n: number): string[] {
  const d = new Date(`${today}T12:00:00Z`)
  return Array.from({ length: n }, (_, i) => {
    const x = new Date(d); x.setUTCDate(d.getUTCDate() - i)
    return x.toISOString().slice(0, 10)
  })
}

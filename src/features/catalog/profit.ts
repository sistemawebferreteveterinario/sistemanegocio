/** Ganancia por unidad base y porcentaje sobre el costo (igual que en la ficha del producto). */
export function profitOf(price: number | null | undefined, cost: number | null | undefined) {
  if (price === null || price === undefined || cost === null || cost === undefined) return null
  const amount = Math.round((Number(price) - Number(cost)) * 100) / 100
  return { amount, pct: Number(cost) > 0 ? (amount / Number(cost)) * 100 : null }
}

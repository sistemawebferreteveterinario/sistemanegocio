export interface AllocTarget { id: string; balance: number }

const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * Vista previa de cómo se aplicará un abono: a las facturas en el orden dado
 * (el mismo que usa la base de datos: vencimiento más próximo primero).
 */
export function allocateFifo(targets: AllocTarget[], amount: number): Map<string, number> {
  const out = new Map<string, number>()
  let rest = r2(amount)
  for (const t of targets) {
    if (rest <= 0) break
    const apply = r2(Math.min(rest, t.balance))
    if (apply > 0) out.set(t.id, apply)
    rest = r2(rest - apply)
  }
  return out
}

/** Valida una aplicación manual. Devuelve el mensaje de error o null. */
export function validateManual(targets: AllocTarget[], manual: Map<string, number>, amount: number): string | null {
  let sum = 0
  for (const [id, v] of manual) {
    if (v === 0) continue
    const t = targets.find((x) => x.id === id)
    if (!t) return 'Factura no válida.'
    if (!(v > 0) || r2(v) !== v) return 'Montos aplicados no válidos.'
    if (v > t.balance) return 'Un monto aplicado supera el saldo de su factura.'
    sum = r2(sum + v)
  }
  if (sum !== r2(amount)) return `Lo aplicado (${sum.toFixed(2)}) debe ser igual al abono (${r2(amount).toFixed(2)}).`
  return null
}

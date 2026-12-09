import { describe, expect, it } from 'vitest'
import { withoutVoided } from './customers.service'

const r = (movement_type: string, amount: number, ids: { sale_id?: string; payment_id?: string } = {}) =>
  ({ movement_type, amount, balance_after: 0, sale_id: ids.sale_id ?? null, payment_id: ids.payment_id ?? null })

describe('withoutVoided', () => {
  it('quita abonos anulados y recalcula el saldo (foto del cliente)', () => {
    const rows = [r('charge', 89, { sale_id: 's1' }), r('payment', -30, { payment_id: 'p1' }), r('payment_void', 30, { payment_id: 'p1' }),
      r('payment', -30, { payment_id: 'p2' }), r('payment_void', 30, { payment_id: 'p2' }), r('payment', -30, { payment_id: 'p3' })]
    const out = withoutVoided(rows, 0)
    expect(out.map((x) => x.movement_type)).toEqual(['charge', 'payment'])
    expect(out.map((x) => x.balance_after)).toEqual([89, 59])
  })
  it('quita la venta anulada completa', () => {
    const out = withoutVoided([r('charge', 100, { sale_id: 's1' }), r('charge', 50, { sale_id: 's2' }), r('charge_void', -100, { sale_id: 's1' })], 10)
    expect(out.map((x) => x.balance_after)).toEqual([60])
  })
  it('deja los pares que no se cancelan exacto', () => {
    const out = withoutVoided([r('charge', 100, { sale_id: 's1' }), r('payment', -40, { payment_id: 'p1' }), r('charge_void', -60, { sale_id: 's1' })], 0)
    expect(out).toHaveLength(3)
  })
})

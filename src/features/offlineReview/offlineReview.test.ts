import { describe, expect, it } from 'vitest'
import { offlineOpSchema, opTitle, rejectedAdvice, type OfflineOpRow } from './offlineReview.service'

const row = (over: Partial<OfflineOpRow> = {}): OfflineOpRow => offlineOpSchema.parse({
  id: '11111111-1111-4111-8111-111111111111', kind: 'payment', status: 'rejected', issues: [], error: 'Cliente no encontrado',
  occurred_at: '2026-12-07T10:00:00Z', received_at: '2026-12-07T12:00:00Z', invoice_code: 'F1-R000001', sale_id: null, result_id: null,
  device_name: 'Caja 1', seller_id: 'u1', seller_name: 'Ana', synced_by_name: 'Ana', reviewed_at: null, reviewed_by_name: null, review_note: null,
  amount: '40.00', method: 'cash', movement_type: null, customer_id: null, customer_name: null, register_name: null, notes: null, ...over,
})

describe('revisión de lo hecho sin internet', () => {
  it('lee montos que llegan como texto', () => {
    expect(row().amount).toBe(40)
    expect(row({ amount: null }).amount).toBeNull()
  })
  it('títulos en lenguaje sencillo', () => {
    expect(opTitle(row())).toBe('Abono en efectivo')
    expect(opTitle(row({ kind: 'cash_movement', movement_type: 'expense' }))).toBe('Dinero sacado de caja')
    expect(opTitle(row({ kind: 'cash_movement', movement_type: 'income' }))).toBe('Dinero metido a caja')
    expect(opTitle(row({ kind: 'sale', method: null }))).toBe('Venta')
  })
  it('solo lo rechazado trae «qué hacer»', () => {
    expect(rejectedAdvice(row())).toMatch(/regístrelo en su ficha/)
    expect(rejectedAdvice(row({ status: 'review' }))).toBeNull()
    for (const kind of ['sale', 'cash_open', 'cash_close', 'cash_movement'] as const) expect(rejectedAdvice(row({ kind }))).toBeTruthy()
  })
  it('rechaza tipos desconocidos', () => {
    expect(() => row({ kind: 'otro' as never })).toThrow()
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CashSummary } from '@/features/pos/pos.service'
import { _setSnapshot, parseSnapshot, type OfflineSnapshot } from './offlineData'
import { _useMemoryQueue, listQueue, memoryStore, syncPending } from './offlineQueue'
import { _resetConnection, checkConnection } from './connection'
import { setOfflineActor } from './offlineContext'
import { applyLocalCash, localCash, offlineCashMovement, offlineCloseCash, offlineOpenCash, rememberCash } from './offlineCash'
import { createOfflinePayment, offlineCustomerList, offlinePayments, offlinePortfolio, offlineReceivables, receivablesWithLocal } from './offlinePayments'
import { createOfflineSale } from './offlinePos'
import { issueText } from './issues'

const snap = (over: Partial<OfflineSnapshot> = {}): OfflineSnapshot => parseSnapshot({
  generated_at: '2026-12-07T10:00:00Z',
  device: { id: 'd1', name: 'Caja 1', invoice_series: 'F1', register_id: 'r1', last_number: 0, last_receipt: 7 },
  store: { id: 's1', name: 'Tienda', timezone: 'America/Managua', currency_symbol: 'C$' },
  settings: { max_discount_percent: 10, require_open_cash_for_sales: true, default_credit_days: 30 },
  products: [{ id: 'p1', name: 'Sal', sku: 'S', barcode: null, track_inventory: true, min_stock: 0, base_unit_symbol: 'lb', category_name: null, image_path: null, quantity: 100 }],
  presentations: [{ id: 'u1', product_id: 'p1', name: 'Libra', factor: 1, price: 10, allows_fraction: true, is_base: true, barcode: null, sort_order: 0 }],
  customers: [
    { id: 'c1', full_name: 'José Pérez', phone: null, id_number: '001', credit_limit: 1000, credit_days: 30, credit_blocked: false, balance: 300 },
    { id: 'c2', full_name: 'Sin Deuda', phone: null, id_number: null, credit_limit: 0, credit_days: null, credit_blocked: false, balance: 0 },
  ],
  receivables: [
    { id: 'rB', customer_id: 'c1', sale_id: 'sB', invoice_code: 'A-000002', original_amount: 200, balance: 200, due_date: '2027-01-30', created_at: '2026-12-02T00:00:00Z' },
    { id: 'rA', customer_id: 'c1', sale_id: 'sA', invoice_code: 'A-000001', original_amount: 150, balance: 100, due_date: '2026-11-01', created_at: '2026-10-01T00:00:00Z' },
  ],
  members: [], registers: [{ id: 'r1', name: 'Caja principal' }, { id: 'r2', name: 'Bodega' }],
  bank_accounts: [{ id: 'b1', name: 'BAC', bank_name: 'BAC', accepts_card: true, accepts_transfer: true }],
  open_sessions: [{ id: 'cs-otro', register_id: 'r2', opened_by: 'u-otro', opened_at: '2026-12-07T08:00:00Z', opening_amount: 0 }],
  ...over,
})

const goOffline = async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', {})
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  await checkConnection()
}
const ana = { userId: 'u-ana', name: 'Ana' }
const summary = (over: Partial<CashSummary> = {}): CashSummary => ({
  session_id: 'cs1', register_id: 'r1', register_name: 'Caja principal', opened_at: '2026-12-07T08:00:00Z', opening_amount: 100,
  cash_sales: 50, cash_payments: 0, income: 0, expense: 0, refunds: 0, voided_same: 0, expected_amount: 150, sales_count: 2, card_total: 0, transfer_total: 0, credit_total: 0, ...over,
})
const pay = (over: Partial<Parameters<typeof createOfflinePayment>[1]> = {}) => ({
  clientOpId: crypto.randomUUID(), customerId: 'c1', amount: 120, method: 'cash' as const, reference: '', notes: '', allocations: null, bankAccountId: null, ...over,
})

beforeEach(async () => { _useMemoryQueue(memoryStore()); await goOffline(); _setSnapshot(snap()); setOfflineActor(ana) })
afterEach(() => { _useMemoryQueue(null); _setSnapshot(null); setOfflineActor(null); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); _resetConnection() })

describe('caja sin internet', () => {
  it('parte de la última cifra vista con internet y suma lo hecho aquí', async () => {
    rememberCash('s1', summary())
    await offlineCashMovement('s1', 'income', 20, 'Sencillo', crypto.randomUUID())
    await offlineCashMovement('s1', 'expense', 15, 'Bolsas', crypto.randomUUID())
    const c = await localCash('s1')
    expect(c).toMatchObject({ session_id: 'cs1', income: 20, expense: -15, expected_amount: 155, offline: true, partial: false })
  })
  it('no deja sacar más efectivo del que hay', async () => {
    rememberCash('s1', summary())
    await expect(offlineCashMovement('s1', 'expense', 151, 'Pago', crypto.randomUUID())).rejects.toThrow(/suficiente efectivo/)
  })
  it('doble clic en un movimiento no lo repite', async () => {
    rememberCash('s1', summary())
    const id = crypto.randomUUID()
    await offlineCashMovement('s1', 'income', 5, 'Sencillo', id)
    await offlineCashMovement('s1', 'income', 5, 'Sencillo', id)
    expect(await listQueue('s1')).toHaveLength(1)
  })
  it('abre caja, vende en ella y la cierra; luego puede abrir otra', async () => {
    rememberCash('s1', null)
    expect(await localCash('s1')).toBeNull()
    await offlineOpenCash('s1', 'r1', 200, 'Fondo')
    const opened = await localCash('s1')
    expect(opened).toMatchObject({ register_name: 'Caja principal', opening_amount: 200, expected_amount: 200, partial: false })
    await createOfflineSale('s1', {
      clientOpId: crypto.randomUUID(), customerId: null, globalDiscount: 0, cashReceived: 30, dueDate: null, notes: '', creditOverride: false,
      payments: [{ method: 'cash', amount: 30 }],
      lines: [{ key: 'k', productId: 'p1', productName: 'Sal', sku: 'S', baseSymbol: 'lb', trackInventory: true, stock: 100,
        presentations: [{ id: 'u1', name: 'Libra', factor: 1, price: 10, allowsFraction: true, isBase: true }], presentationId: 'u1', quantity: 3, discount: 0 }],
    })
    expect(await localCash('s1')).toMatchObject({ cash_sales: 30, sales_count: 1, expected_amount: 230 })
    await expect(offlineOpenCash('s1', 'r1', 0, '')).rejects.toThrow(/ya tiene una caja abierta/)
    const closed = await offlineCloseCash('s1', opened!.session_id, 225, 'Faltan 5')
    expect(closed).toMatchObject({ counted_amount: 225, difference: -5 })
    expect(await localCash('s1')).toBeNull()
    const ops = await listQueue('s1')
    expect(ops.map((o) => o.kind)).toEqual(['apertura', 'venta', 'cierre'])
    expect(ops[1]?.data).toMatchObject({ cash_session_id: opened!.session_id })
    expect(ops[2]?.data).toMatchObject({ session_id: opened!.session_id, counted_amount: 225, expected_estimate: 230 })
    await offlineOpenCash('s1', 'r1', 50, '')
    expect(await localCash('s1')).toMatchObject({ opening_amount: 50 })
  })
  it('no abre una caja que otra persona tiene abierta', async () => {
    rememberCash('s1', null)
    await expect(offlineOpenCash('s1', 'r2', 0, '')).rejects.toThrow(/abierta por otro usuario/)
  })
  it('si nunca se vio la caja con internet, usa la descarga y avisa que la cifra es parcial', async () => {
    _setSnapshot(snap({ open_sessions: [{ id: 'cs9', register_id: 'r1', opened_by: 'u-ana', opened_at: '2026-12-07T08:00:00Z', opening_amount: 80 }] }))
    const c = await localCash('s1')
    expect(c).toMatchObject({ session_id: 'cs9', opening_amount: 80, partial: true })
    const closed = await offlineCloseCash('s1', 'cs9', 300, '')
    expect(closed.difference).toBeUndefined()
    expect((await listQueue('s1'))[0]?.data).toMatchObject({ expected_estimate: null })
  })
  it('lo ya enviado y reflejado en la cifra guardada no se suma dos veces', () => {
    const base = summary()
    const op = { kind: 'movimiento', status: 'aplicada', sentAt: '2026-12-07T09:00:00Z', data: { seller_id: 'u-ana', session_id: 'cs1', type: 'income', amount: 10 }, receipt: {} }
    expect(applyLocalCash(base, [op] as never, 'u-ana', false)?.expected_amount).toBe(160)
  })
})

describe('abonos sin internet', () => {
  it('aplica a las facturas que vencen antes y descuenta lo cobrado aquí', async () => {
    rememberCash('s1', summary())
    const r = await createOfflinePayment('s1', pay())
    expect(r).toMatchObject({ code: 'F1-R000008', balance_after: 180, existing: false })
    expect(r.payment_id).toMatch(/^local-/)
    const recs = await offlineReceivables('s1', 'c1')
    expect(recs.map((x) => [x.invoice_code, x.balance])).toEqual([['A-000002', 180]])
    const [op] = await listQueue('s1')
    expect(op?.receipt).toMatchObject({ balance_before: 300, balance_after: 180, allocations: [{ invoice_code: 'A-000001', amount: 100 }, { invoice_code: 'A-000002', amount: 20 }] })
    expect(op?.data).toMatchObject({ receipt_code: 'F1-R000008', cash_session_id: 'cs1', method: 'cash' })
    expect(await localCash('s1')).toMatchObject({ cash_payments: 120, expected_amount: 270 })
    expect((await createOfflinePayment('s1', pay({ amount: 10 }))).code).toBe('F1-R000009')
  })
  it('reintento con el mismo identificador no duplica', async () => {
    rememberCash('s1', summary())
    const p = pay()
    await createOfflinePayment('s1', p)
    expect(await createOfflinePayment('s1', p)).toMatchObject({ existing: true, code: 'F1-R000008' })
    expect(await listQueue('s1')).toHaveLength(1)
  })
  it('valida como la nube', async () => {
    rememberCash('s1', summary())
    await expect(createOfflinePayment('s1', pay({ amount: 301 }))).rejects.toThrow(/no puede superar el saldo/)
    await expect(createOfflinePayment('s1', pay({ customerId: 'c2', amount: 1 }))).rejects.toThrow(/no tiene saldo/)
    await expect(createOfflinePayment('s1', pay({ allocations: [{ receivable_id: 'rB', amount: 10 }] }))).rejects.toThrow(/vencen antes/)
    await expect(createOfflinePayment('s1', pay({ method: 'card' }))).rejects.toThrow(/cuenta bancaria/)
    rememberCash('s1', null)
    await expect(createOfflinePayment('s1', pay())).rejects.toThrow(/Abra su caja/)
    // Con tarjeta no hace falta caja.
    expect((await createOfflinePayment('s1', pay({ method: 'card', bankAccountId: 'b1', reference: '1234' }))).balance_after).toBe(180)
  })
  it('la cartera y la lista de clientes reflejan lo fiado y lo abonado aquí', async () => {
    rememberCash('s1', summary())
    await createOfflinePayment('s1', pay({ amount: 100 }))
    expect(await offlinePortfolio('s1')).toEqual({ customers: 1, total: 200, overdue: 0 })
    const list = await offlineCustomerList('s1', { search: 'jose', status: 'active', debt: 'with_balance', page: 0, pageSize: 25 })
    expect(list.rows[0]).toMatchObject({ balance: 200, open_invoices: 1, is_overdue: false, available_credit: 800 })
    const pays = await offlinePayments('s1', { customerId: 'c1', status: 'all', from: '', to: '', page: 0, pageSize: 25 })
    expect(pays.rows[0]).toMatchObject({ code: 'F1-R000008', amount: 100, balance_after: 200, local: true })
  })
  it('las ventas al crédito sin enviar aparecen como facturas pendientes', () => {
    const op = { id: 'x', kind: 'venta', status: 'pendiente', sentAt: null, invoice: 'F1-000003', createdAt: '2026-12-07T12:00:00Z',
      receipt: { customer_id: 'c1', credit: 40, due_date: '2027-01-06' } }
    const m = receivablesWithLocal(snap(), [op] as never)
    expect(m.get('c1')?.map((r) => r.invoice_code)).toEqual(['A-000001', 'F1-000003', 'A-000002'])
  })
})

describe('envío de caja y abonos', () => {
  it('envía todo en orden por sync_offline_op con el tipo de la nube', async () => {
    localStorage.setItem('pos.device', JSON.stringify({ token: 'T'.repeat(43), storeId: 's1', storeName: 'T' }))
    rememberCash('s1', null)
    await offlineOpenCash('s1', 'r1', 100, '')
    await createOfflinePayment('s1', pay({ amount: 50 }))
    const cur = await localCash('s1')
    await offlineCloseCash('s1', cur!.session_id, 150, '')
    // Vuelve el internet
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    const { getSupabase } = await import('@/lib/supabase')
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
    await checkConnection()
    const kinds: string[] = []
    vi.spyOn(getSupabase(), 'rpc').mockImplementation(((fn: string, args: { p_op: { kind: string; receipt_code?: string } }) => {
      expect(fn).toBe('sync_offline_op')
      kinds.push(args.p_op.kind)
      return Promise.resolve({ data: { status: 'applied', result_id: 'x', invoice_code: args.p_op.receipt_code ?? null, issues: [], error: null }, error: null })
    }) as never)
    expect(await syncPending('s1')).toBe(3)
    expect(kinds).toEqual(['cash_open', 'payment', 'cash_close'])
    expect((await listQueue('s1')).every((o) => o.status === 'aplicada')).toBe(true)
  })
  it('explica lo que quedó para revisar', () => {
    expect(issueText({ code: 'OVERPAYMENT', applied: 40, excess: 20, method: 'cash' })).toMatch(/se abonaron C\$ 40.00 y sobran C\$ 20.00 \(quedaron en la caja/)
    expect(issueText({ code: 'CASH_EXPECTED_CHANGED', device_expected: 100, expected: 90 })).toMatch(/esperaba C\$ 100.00.*C\$ 90.00/)
    expect(issueText({ code: 'REGISTER_BUSY' })).toMatch(/otra persona/)
  })
})

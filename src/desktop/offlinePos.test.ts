import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CartLine } from '@/features/pos/cart'
import type { CreateSaleInput } from '@/features/pos/pos.service'
import { buildOfflineSale, createOfflineSale, filterCustomers, filterProducts, matchCode, offlineCash, offlineSelling, rememberCash, setOfflineActor, toPosProducts } from './offlinePos'
import { _setSnapshot, parseSnapshot, type OfflineSnapshot } from './offlineData'
import { _useMemoryQueue, enqueueSale, formatInvoice, listQueue, memoryStore, syncPending, unsyncedEffects, type QueuedOp } from './offlineQueue'
import { _resetConnection, checkConnection } from './connection'
import { issueText } from './issues'

const snap = (): OfflineSnapshot => parseSnapshot({
  generated_at: '2026-12-07T10:00:00Z',
  device: { id: 'd1', name: 'Caja 1', invoice_series: 'F1', register_id: 'r1', last_number: 41 },
  store: { id: 's1', name: 'Tienda', timezone: 'America/Managua', currency_symbol: 'C$' },
  settings: { max_discount_percent: 10, require_open_cash_for_sales: true, default_credit_days: 30, allow_negative_stock: false },
  products: [
    { id: 'p1', name: 'Concentrado Pollito', sku: 'CON-1', barcode: '7790001', track_inventory: true, min_stock: 0, base_unit_symbol: 'lb', category_name: null, image_path: null, quantity: 100 },
    { id: 'p2', name: 'Vacuna Ñandú', sku: 'VAC-2', barcode: null, track_inventory: true, min_stock: 0, base_unit_symbol: 'u', category_name: null, image_path: null, quantity: 5 },
  ],
  presentations: [
    { id: 'u2', product_id: 'p1', name: 'Saco 100 lb', factor: 100, price: 1500, allows_fraction: false, is_base: false, barcode: '7790002', sort_order: 1, unit_symbol: 'saco' },
    { id: 'u1', product_id: 'p1', name: 'Libra', factor: 1, price: 16, allows_fraction: true, is_base: true, barcode: null, sort_order: 0, unit_symbol: 'lb' },
    { id: 'u3', product_id: 'p2', name: 'Unidad', factor: 1, price: 80, allows_fraction: false, is_base: true, barcode: null, sort_order: 0 },
  ],
  customers: [{ id: 'c1', full_name: 'José Pérez', phone: '8888', id_number: null, credit_limit: 1000, credit_days: 15, credit_blocked: false, balance: 200 }],
  receivables: [], members: [], registers: [{ id: 'r1', name: 'Caja principal' }], bank_accounts: [],
  open_sessions: [{ id: 'cs1', register_id: 'r1', opened_by: 'u-ana', opened_at: '2026-12-07T08:00:00Z' }],
})

const line = (over: Partial<CartLine> = {}): CartLine => ({
  key: 'k1', productId: 'p1', productName: 'Concentrado Pollito', sku: 'CON-1', baseSymbol: 'lb', trackInventory: true, stock: 100,
  presentations: [{ id: 'u1', name: 'Libra', factor: 1, price: 16, allowsFraction: true, isBase: true }, { id: 'u2', name: 'Saco 100 lb', factor: 100, price: 1500, allowsFraction: false, isBase: false, unitSymbol: 'saco' }],
  presentationId: 'u1', quantity: 3, discount: 0, ...over,
})
const sale = (over: Partial<CreateSaleInput> = {}): CreateSaleInput => ({
  clientOpId: '11111111-1111-4111-8111-111111111111', lines: [line()], payments: [{ method: 'cash', amount: 48 }], customerId: null,
  globalDiscount: 0, cashReceived: 50, dueDate: null, notes: '', creditOverride: false, ...over,
})
const ctx = { storeId: 's1', series: 'F1', serverLast: 41, seller: { userId: 'u-ana', name: 'Ana' }, customer: null, cashSessionId: 'cs1', timeZone: 'America/Managua', defaultCreditDays: 30, now: new Date('2026-12-07T15:00:00Z') }

beforeEach(() => { _useMemoryQueue(memoryStore()) })
afterEach(() => { _useMemoryQueue(null); _setSnapshot(null); setOfflineActor(null); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); _resetConnection() })

describe('productos y clientes sin internet', () => {
  it('arma los productos con sus presentaciones (la base primero) y descuenta lo vendido sin enviar', () => {
    const list = toPosProducts(snap(), new Map([['p1', 30]]))
    expect(list[0]?.presentations.map((p) => p.id)).toEqual(['u1', 'u2'])
    expect(list[0]?.stock).toBe(70)
    expect(list[0]?.presentations.map((p) => p.unitSymbol)).toEqual(['lb', 'saco'])
    expect(list[1]?.presentations[0]?.unitSymbol).toBeNull()
  })
  it('busca sin importar tildes ni mayúsculas, y por código', () => {
    const list = toPosProducts(snap(), new Map())
    expect(filterProducts(list, 'nandu').map((p) => p.id)).toEqual(['p2'])
    expect(filterProducts(list, 'con-1').map((p) => p.id)).toEqual(['p1'])
    expect(matchCode(snap(), list, '7790002')).toMatchObject({ product: { id: 'p1' }, presentationId: 'u2' })
    expect(matchCode(snap(), list, '7790001')).toMatchObject({ presentationId: 'u1' })
    expect(matchCode(snap(), list, 'vac-2')).toMatchObject({ product: { id: 'p2' } })
    expect(matchCode(snap(), list, '000')).toBeNull()
  })
  it('el saldo del cliente suma lo fiado sin enviar', () => {
    expect(filterCustomers(snap(), 'jose', new Map([['c1', 50]]))[0]?.balance).toBe(250)
  })
})

describe('venta sin internet', () => {
  it('envía el precio que se cobró y arma el ticket', () => {
    const { data, receipt } = buildOfflineSale(sale(), ctx, 'F1-000042')
    expect(data).toMatchObject({ seller_id: 'u-ana', invoice_code: 'F1-000042', cash_session_id: 'cs1', cash_received: 50,
      items: [{ product_unit_id: 'u1', quantity: 3, unit_price: 16, discount_amount: 0 }] })
    expect(receipt).toMatchObject({ total: 48, change: 2, credit: 0, lines: [{ base_qty: 3, total: 48 }] })
  })
  it('cliente ocasional: el nombre viaja con la venta y sale en el ticket, sin cliente', () => {
    const { data, receipt } = buildOfflineSale(sale({ customerLabel: '  Don   Pedro ' }), ctx, 'F1-1')
    expect(data).toMatchObject({ customer_id: null, customer_label: 'Don Pedro' })
    expect(receipt).toMatchObject({ customer_id: null, customer_name: 'Don Pedro' })
    const { data: d2 } = buildOfflineSale(sale({ customerLabel: '' }), ctx, 'F1-2')
    expect(d2.customer_label).toBeNull()
  })
  it('con cliente registrado no se envía nombre ocasional', () => {
    const c = { id: 'c1', full_name: 'José', phone: null, id_number: null, credit_limit: 1000, credit_days: 15, credit_blocked: false, balance: 200 }
    const { data } = buildOfflineSale(sale({ customerId: 'c1', customerLabel: 'Otro' }), { ...ctx, customer: c }, 'F1-1')
    expect(data).toMatchObject({ customer_id: 'c1', customer_label: null })
  })
  it('el ticket lleva la unidad abreviada de la presentación', () => {
    const l = line({ presentationId: 'u2', quantity: 1 })
    const { receipt } = buildOfflineSale(sale({ lines: [l], payments: [{ method: 'cash', amount: 1500 }], cashReceived: 1500 }), ctx, 'F1-1')
    expect(receipt.lines[0]).toMatchObject({ unit: 'Saco 100 lb', unit_symbol: 'saco' })
  })
  it('al crédito: vence según los días del cliente, contados desde el día local', () => {
    const c = { id: 'c1', full_name: 'José', phone: null, id_number: null, credit_limit: 1000, credit_days: 15, credit_blocked: false, balance: 200 }
    const { data, receipt } = buildOfflineSale(sale({ payments: [], cashReceived: null, customerId: 'c1' }), { ...ctx, customer: c, now: new Date('2026-12-08T03:00:00Z') }, 'F1-1')
    expect(data.due_date).toBe('2026-12-22') // 7 dic en Managua + 15
    expect(receipt).toMatchObject({ prev_balance: 200, credit: 48, new_balance: 248 })
  })
  it('reparte el descuento general como la nube', () => {
    const lines = [line(), line({ key: 'k2', productId: 'p2', presentations: [{ id: 'u3', name: 'Unidad', factor: 1, price: 80, allowsFraction: false, isBase: true }], presentationId: 'u3', quantity: 1 })]
    const { receipt } = buildOfflineSale(sale({ lines, globalDiscount: 10, payments: [{ method: 'cash', amount: 118 }], cashReceived: 118 }), ctx, 'F1-1')
    expect(receipt.lines.map((l) => l.discount)).toEqual([3.75, 6.25])
    expect(receipt.total).toBe(118)
  })
  it('no deja vender al crédito sin cliente ni con el crédito bloqueado', () => {
    expect(() => buildOfflineSale(sale({ payments: [] }), ctx, 'F1-1')).toThrow(/seleccione un cliente/)
    const c = { id: 'c1', full_name: 'José', phone: null, id_number: null, credit_limit: 1000, credit_days: 15, credit_blocked: true, balance: 0 }
    expect(() => buildOfflineSale(sale({ payments: [], customerId: 'c1' }), { ...ctx, customer: c }, 'F1-1')).toThrow(/bloqueado/)
    expect(() => buildOfflineSale(sale({ cashReceived: 20 }), ctx, 'F1-1')).toThrow(/menor/)
  })
})

describe('numeración y cola', () => {
  const build = (id: string) => (invoice: string) => buildOfflineSale(sale({ clientOpId: id }), ctx, invoice)
  it('continúa la serie desde lo que tiene la nube y nunca repite', async () => {
    const [a, b] = await Promise.all([enqueueSale('s1', 'F1', 41, build('a')), enqueueSale('s1', 'F1', 41, build('b'))])
    expect([a.invoice, b.invoice]).toEqual(['F1-000042', 'F1-000043'])
    // Si la nube va más adelante (otra descarga), sigue desde ahí.
    expect((await enqueueSale('s1', 'F1', 50, build('c'))).invoice).toBe('F1-000051')
    // Si la descarga es vieja, sigue con lo del equipo.
    expect((await enqueueSale('s1', 'F1', 10, build('d'))).invoice).toBe('F1-000052')
    expect(formatInvoice('F2', 7)).toBe('F2-000007')
  })
  it('lo ya reflejado en la descarga no se descuenta dos veces', () => {
    const op = (status: QueuedOp['status'], sentAt: string | null) => ({ kind: 'venta', status, sentAt, receipt: { lines: [{ product_id: 'p1', base_qty: 5 }], customer_id: 'c1', credit: 10 } }) as unknown as QueuedOp
    const e = unsyncedEffects([op('pendiente', null), op('aplicada', '2026-12-07T09:00:00Z'), op('aplicada', '2026-12-07T11:00:00Z'), op('rechazada', null)], '2026-12-07T10:00:00Z')
    expect(e.stock.get('p1')).toBe(10)
    expect(e.credit.get('c1')).toBe(20)
  })
})

describe('punto de venta sin internet', () => {
  const goOffline = async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {})
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await checkConnection()
  }
  it('solo con escritorio, sin internet y con datos descargados', async () => {
    expect(offlineSelling('s1')).toBe(false)
    await goOffline()
    expect(offlineSelling('s1')).toBe(false)
    _setSnapshot(snap())
    expect(offlineSelling('s1')).toBe(true)
    expect(offlineSelling('otra')).toBe(false)
  })
  it('usa la caja conocida de quien vende y registra la venta con la serie', async () => {
    await goOffline(); _setSnapshot(snap()); setOfflineActor({ userId: 'u-ana', name: 'Ana' })
    expect(await offlineCash('s1')).toMatchObject({ session_id: 'cs1', register_name: 'Caja principal', offline: true, partial: true })
    const r = await createOfflineSale('s1', sale())
    expect(r).toMatchObject({ invoice_code: 'F1-000042', total: 48, change_amount: 2 })
    expect(r.sale_id).toMatch(/^local-/)
    expect((await listQueue('s1'))[0]).toMatchObject({ status: 'pendiente', invoice: 'F1-000042' })
  })
  it('si cerró la caja con internet, sin internet no vende', async () => {
    await goOffline(); _setSnapshot(snap()); setOfflineActor({ userId: 'u-ana', name: 'Ana' })
    rememberCash('s1', null)
    await expect(createOfflineSale('s1', sale())).rejects.toThrow(/Abra su caja/)
  })
})

describe('envío al volver el internet', () => {
  it('envía en orden, marca el resultado y no reenvía lo ya enviado', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {})
    localStorage.setItem('pos.device', JSON.stringify({ token: 'T'.repeat(43), storeId: 's1', storeName: 'T' }))
    const calls: string[] = []
    const { getSupabase } = await import('@/lib/supabase')
    vi.spyOn(getSupabase(), 'rpc').mockImplementation(((_fn: string, args: { p_op: { invoice_code: string } }) => {
      calls.push(args.p_op.invoice_code)
      const status = calls.length === 2 ? 'review' : 'applied'
      return Promise.resolve({ data: { status, sale_id: 'x', invoice_code: args.p_op.invoice_code, issues: status === 'review' ? [{ code: 'NEGATIVE_STOCK', product: 'P', stock: -1 }] : [], error: null }, error: null })
    }) as never)
    await enqueueSale('s1', 'F1', 0, (inv) => buildOfflineSale(sale({ clientOpId: 'a' }), ctx, inv))
    await enqueueSale('s1', 'F1', 0, (inv) => buildOfflineSale(sale({ clientOpId: 'b' }), ctx, inv))
    expect(await syncPending('s1')).toBe(2)
    expect(calls).toEqual(['F1-000001', 'F1-000002'])
    expect((await listQueue('s1')).map((o) => o.status)).toEqual(['aplicada', 'revision'])
    expect(await syncPending('s1')).toBe(0)
    expect(calls).toHaveLength(2)
  })
  it('sin conexión deja todo pendiente para reintentar', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {})
    localStorage.setItem('pos.device', JSON.stringify({ token: 'T'.repeat(43), storeId: 's1', storeName: 'T' }))
    const { getSupabase } = await import('@/lib/supabase')
    vi.spyOn(getSupabase(), 'rpc').mockResolvedValue({ data: null, error: { message: 'TypeError: Failed to fetch', code: '', hint: null, details: '' } } as never)
    await enqueueSale('s1', 'F1', 0, (inv) => buildOfflineSale(sale({ clientOpId: 'a' }), ctx, inv))
    expect(await syncPending('s1')).toBe(0)
    expect((await listQueue('s1'))[0]).toMatchObject({ status: 'pendiente', attempts: 1 })
  })
  it('explica lo que quedó para revisar', () => {
    expect(issueText({ code: 'PRICE_CHANGED', product: 'Sal', device_price: 10, current_price: 12 })).toBe('«Sal»: se cobró a C$ 10.00; el precio actual es C$ 12.00.')
    expect(issueText({ code: 'RENUMBERED', device_invoice: 'F1-000001', invoice: 'F1-000009' })).toMatch(/quedó como F1-000009/)
  })
})

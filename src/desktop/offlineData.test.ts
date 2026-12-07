import { afterEach, describe, expect, it, vi } from 'vitest'
import { isStale, parseSnapshot, summarize, refreshSnapshot, getSyncState, _resetOfflineData, STALE_AFTER_MS } from './offlineData'
import { seriesProblem } from '@/features/users/users.service'

const snap = () => ({
  generated_at: '2026-12-07T10:00:00Z',
  device: { id: 'd1', name: 'Caja 1', invoice_series: 'F1', register_id: 'r1', last_number: 41 },
  store: { id: 's1', name: 'Tienda', timezone: 'America/Managua' },
  settings: { max_discount_percent: 10 },
  products: [{ id: 'p1' }, { id: 'p2' }],
  presentations: [],
  customers: [{ id: 'c1' }],
  receivables: [],
  members: [{ member_id: 'm1' }, { member_id: 'm2' }, { member_id: 'm3' }],
  registers: [{ id: 'r1', name: 'Caja principal' }],
  bank_accounts: [],
})

afterEach(() => { _resetOfflineData(); vi.unstubAllGlobals(); localStorage.clear() })

describe('descarga para trabajar sin internet', () => {
  it('acepta una descarga completa y resume lo guardado', () => {
    const s = summarize(parseSnapshot(snap()), '2026-12-07T10:00:05Z')
    expect(s).toEqual({ storeId: 's1', downloadedAt: '2026-12-07T10:00:05Z', series: 'F1', registerName: 'Caja principal',
      lastNumber: 41, products: 2, customers: 1, members: 3, receivables: 0 })
  })

  it('rechaza descargas incompletas (no guarda datos a medias)', () => {
    expect(() => parseSnapshot(null)).toThrow()
    expect(() => parseSnapshot({ ...snap(), products: null })).toThrow(/products/)
    expect(() => parseSnapshot({ ...snap(), device: {} })).toThrow(/equipo/)
    const sinClientes: Record<string, unknown> = snap()
    delete sinClientes.customers
    expect(() => parseSnapshot(sinClientes)).toThrow(/customers/)
  })

  it('avisa cuando los datos tienen más de un día', () => {
    const now = Date.parse('2026-12-08T12:00:00Z')
    expect(isStale(null, now)).toBe(true)
    expect(isStale('2026-12-08T11:00:00Z', now)).toBe(false)
    expect(isStale(new Date(now - STALE_AFTER_MS - 1).toISOString(), now)).toBe(true)
  })

  it('en el navegador no descarga nada', async () => {
    await refreshSnapshot('s1')
    expect(getSyncState().status).toBe('idle')
  })

  it('en el escritorio, sin equipo autorizado no intenta descargar', async () => {
    vi.stubGlobal('__TAURI_INTERNALS__', {})
    await refreshSnapshot('s1')
    expect(getSyncState().status).toBe('no-device')
  })
})

describe('serie de factura del equipo', () => {
  it('valida el formato igual que el servidor', () => {
    expect(seriesProblem('', 'F')).toBeNull()
    expect(seriesProblem('f2', 'F')).toBeNull()
    expect(seriesProblem('1X', 'F')).toMatch(/letra/)
    expect(seriesProblem('F-1', 'F')).toMatch(/letra/)
    expect(seriesProblem('ABCDEFG', 'F')).toMatch(/6/)
    expect(seriesProblem('f', 'F')).toMatch(/en línea/)
  })
})

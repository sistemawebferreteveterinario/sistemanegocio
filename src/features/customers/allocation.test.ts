import { describe, expect, it } from 'vitest'
import { allocateFifo, validateManual } from './allocation'

const recs = [{ id: 'a', balance: 500 }, { id: 'b', balance: 300 }, { id: 'c', balance: 100.5 }]

describe('allocateFifo', () => {
  it('cubre primero las facturas más antiguas', () => {
    expect([...allocateFifo(recs, 600)]).toEqual([['a', 500], ['b', 100]])
  })
  it('abono exacto al total', () => {
    expect([...allocateFifo(recs, 900.5)]).toEqual([['a', 500], ['b', 300], ['c', 100.5]])
  })
  it('redondea a centavos', () => {
    expect([...allocateFifo(recs, 0.1 + 0.2)]).toEqual([['a', 0.3]])
  })
})

describe('validateManual', () => {
  it('acepta una aplicación que suma el abono', () => {
    expect(validateManual(recs, new Map([['b', 200], ['c', 50]]), 250)).toBeNull()
  })
  it('rechaza si la suma no coincide', () => {
    expect(validateManual(recs, new Map([['b', 200]]), 250)).toMatch(/debe ser igual/)
  })
  it('rechaza montos mayores al saldo de la factura', () => {
    expect(validateManual(recs, new Map([['c', 200]]), 200)).toMatch(/supera/)
  })
})

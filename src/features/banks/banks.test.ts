import { describe, expect, it } from 'vitest'
import { accountsAny, accountsFor, type BankChoices } from './banks.service'

const acc = (id: string, card: boolean, transfer: boolean) => ({ id, name: id, bank_name: 'B', accepts_card: card, accepts_transfer: transfer })

describe('accountsFor', () => {
  it('filtra por medio y propone la única', () => {
    const c: BankChoices = { accounts: [acc('a', true, false), acc('b', false, true)], defaultCard: null, defaultTransfer: null }
    expect(accountsFor(c, 'card')).toEqual({ list: [c.accounts[0]], preset: 'a' })
    expect(accountsFor(c, 'transfer').preset).toBe('b')
  })
  it('con varias usa la predeterminada o pide elegir', () => {
    const c: BankChoices = { accounts: [acc('a', true, true), acc('b', true, true)], defaultCard: 'b', defaultTransfer: null }
    expect(accountsFor(c, 'card').preset).toBe('b')
    expect(accountsFor(c, 'transfer').preset).toBe('')
  })
  it('ignora una predeterminada que no acepta el medio', () => {
    const c: BankChoices = { accounts: [acc('a', true, true), acc('b', false, true)], defaultCard: 'b', defaultTransfer: null }
    expect(accountsFor(c, 'card').preset).toBe('a')
  })
  it('sin datos no propone nada', () => {
    expect(accountsFor(undefined, 'card')).toEqual({ list: [], preset: '' })
    expect(accountsAny(undefined)).toEqual({ list: [], preset: '' })
  })
})

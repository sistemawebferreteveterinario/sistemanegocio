import { describe, expect, it } from 'vitest'
import { focusedBarcodeField } from './scanContext'

describe('casilla de código con el cursor (teléfono conectado)', () => {
  const make = (attrs: Record<string, string> = {}) => {
    const el = document.createElement('input')
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
    document.body.appendChild(el)
    el.focus()
    return el
  }
  it('devuelve la casilla «Código / QR» enfocada', () => {
    const el = make({ 'data-barcode-field': '' })
    expect(focusedBarcodeField()).toBe(el)
    el.remove()
  })
  it('ignora otras casillas (buscar, precio)', () => {
    const el = make()
    expect(focusedBarcodeField()).toBeNull()
    el.remove()
  })
  it('sin cursor en ninguna casilla: null', () => {
    (document.activeElement as HTMLElement | null)?.blur()
    expect(focusedBarcodeField()).toBeNull()
  })
})

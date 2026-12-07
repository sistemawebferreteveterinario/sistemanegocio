import { afterEach, describe, expect, it } from 'vitest'
import { getAutoPrint, setAutoPrint } from './autoPrint'

afterEach(() => localStorage.clear())
describe('imprimir automáticamente', () => {
  it('apagado por defecto y se recuerda en el equipo', () => {
    expect(getAutoPrint()).toBe(false)
    setAutoPrint(true); expect(getAutoPrint()).toBe(true)
    setAutoPrint(false); expect(getAutoPrint()).toBe(false)
  })
})

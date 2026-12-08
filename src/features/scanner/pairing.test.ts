import { describe, expect, it } from 'vitest'
import {
  deviceLinkId, forgetGuestLink, hostAuto, hostLinkCode, hostWasPaired, retryDelay,
  saveGuestLink, savedGuestLink, setGuestAuto, setHostAuto,
} from './pairing'

function mem() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m }
}
const STORE = '5ef942c8-a16f-4b6c-9253-4f3d860087ce'

describe('recordar la conexión del lector', () => {
  it('el teléfono conserva el mismo identificador', () => {
    const s = mem()
    const a = deviceLinkId(s)
    expect(a).toMatch(/^[0-9a-f-]{36}$/)
    expect(deviceLinkId(s)).toBe(a)
  })

  it('la computadora usa siempre el mismo código hasta pedir uno nuevo', () => {
    const s = mem()
    expect(hostWasPaired(STORE, s)).toBe(false)
    const c = hostLinkCode(STORE, {}, s)
    expect(c).toMatch(/^[A-Z2-9]{6}$/)
    expect(hostLinkCode(STORE, {}, s)).toBe(c)
    expect(hostWasPaired(STORE, s)).toBe(true)
    let renewed = c
    for (let i = 0; i < 5 && renewed === c; i++) renewed = hostLinkCode(STORE, { renew: true }, s)
    expect(renewed).not.toBe(c)
    expect(hostLinkCode(STORE, {}, s)).toBe(renewed)
  })

  it('recibir automáticamente viene encendido y se puede apagar', () => {
    const s = mem()
    expect(hostAuto(STORE, s)).toBe(true)
    setHostAuto(STORE, false, s)
    expect(hostAuto(STORE, s)).toBe(false)
    setHostAuto(STORE, true, s)
    expect(hostAuto(STORE, s)).toBe(true)
  })

  it('el teléfono recuerda la computadora, apaga el automático y la olvida', () => {
    const s = mem()
    expect(savedGuestLink(STORE, s)).toBeNull()
    saveGuestLink(STORE, { code: 'K7P2QX', hostName: 'Caja · computadora', auto: true }, s)
    expect(savedGuestLink(STORE, s)).toEqual({ code: 'K7P2QX', hostName: 'Caja · computadora', auto: true })
    setGuestAuto(STORE, false, s)
    expect(savedGuestLink(STORE, s)?.auto).toBe(false)
    forgetGuestLink(STORE, s)
    expect(savedGuestLink(STORE, s)).toBeNull()
  })

  it('ignora datos dañados', () => {
    const s = mem()
    s.setItem(`lector:tel:${STORE}`, '{malo')
    expect(savedGuestLink(STORE, s)).toBeNull()
    s.setItem(`lector:tel:${STORE}`, JSON.stringify({ code: 'abc', hostName: 'x' }))
    expect(savedGuestLink(STORE, s)).toBeNull()
    s.setItem(`lector:pc:${STORE}`, 'xx')
    expect(hostWasPaired(STORE, s)).toBe(false)
  })

  it('reintenta cada vez más espaciado y al final se detiene', () => {
    expect(retryDelay(0)).toBe(5_000)
    expect(retryDelay(3)).toBe(30_000)
    expect(retryDelay(10)).toBe(60_000)
    expect(retryDelay(40)).toBeNull()
  })
})

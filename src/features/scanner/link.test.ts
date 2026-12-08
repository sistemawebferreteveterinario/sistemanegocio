import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { linkQrText, newLinkCode, parseLinkQr, startGuest, startHost, type Payload, type Transport } from './link'

/** Canal simulado: lo que envía uno lo reciben los demás (no uno mismo). */
function bus() {
  const members: Array<{ handlers: Map<string, Array<(p: Payload) => void>>; open: boolean }> = []
  const join = (): Transport => {
    const me = { handlers: new Map<string, Array<(p: Payload) => void>>(), open: true }
    members.push(me)
    return {
      send: (event, payload) => { if (!me.open) return; for (const m of members) if (m !== me && m.open) for (const cb of m.handlers.get(event) ?? []) cb(structuredClone(payload)) },
      on: (event, cb) => { me.handlers.set(event, [...(me.handlers.get(event) ?? []), cb]) },
      close: () => { me.open = false },
    }
  }
  return { join }
}

const STORE = '0b7f2a9e-1c2d-4e5f-8a9b-0c1d2e3f4a5b'

describe('código y QR de enlace', () => {
  it('código de 6 caracteres fáciles de leer', () => {
    const c = newLinkCode()
    expect(c).toMatch(/^[A-Z2-9]{6}$/)
    expect(c).not.toMatch(/[01OI]/)
  })
  it('el QR se lee de vuelta; otros textos no', () => {
    expect(parseLinkQr(linkQrText(STORE, 'K7P2QX'))).toEqual({ storeId: STORE, code: 'K7P2QX' })
    expect(parseLinkQr('7441000000037')).toBeNull()
    expect(parseLinkQr(`POSLINK1:${STORE}:k7p2qx`)).toBeNull()
  })
})

describe('teléfono ↔ computadora', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('el teléfono se conecta, envía códigos y la computadora los recibe', async () => {
    const b = bus()
    const scans: string[] = []
    const peersSeen: number[] = []
    const host = startHost(b.join(), { name: 'Caja 1', onScan: (c) => scans.push(c), onPeers: (p) => peersSeen.push(p.length) })
    const guest = await startGuest(b.join(), { id: 'tel-1', name: 'Ana (teléfono)', onLost: () => {} })
    expect(guest.hostName).toBe('Caja 1')
    expect(host.peers().map((p) => p.name)).toEqual(['Ana (teléfono)'])
    await guest.send('7441000000037')
    await guest.send('  P00004 ')
    expect(scans).toEqual(['7441000000037', 'P00004'])
    expect(host.peers()[0]!.scans).toBe(2)
    guest.close()
    expect(host.peers()).toHaveLength(0)
    expect(peersSeen.at(-1)).toBe(0)
    host.close()
  })

  it('sin computadora: avisa que no respondió', async () => {
    const b = bus()
    const p = startGuest(b.join(), { id: 'tel-1', name: 'Ana', onLost: () => {} })
    const done = expect(p).rejects.toThrow(/no respondió/)
    await vi.advanceTimersByTimeAsync(10_500)
    await done
  })

  it('si la computadora se cierra, el envío falla y el teléfono se entera', async () => {
    const b = bus()
    const host = startHost(b.join(), { name: 'Caja 1', onScan: () => {}, onPeers: () => {} })
    let lost = false
    const guest = await startGuest(b.join(), { id: 'tel-1', name: 'Ana', onLost: () => { lost = true }, ackTimeoutMs: 3000 })
    host.close()
    const sent = expect(guest.send('123')).rejects.toThrow(/no confirmó/)
    await vi.advanceTimersByTimeAsync(3500)
    await sent
    await vi.advanceTimersByTimeAsync(60_000)
    expect(lost).toBe(true)
  })

  it('un teléfono que deja de avisar sale de la lista', async () => {
    const b = bus()
    const host = startHost(b.join(), { name: 'Caja 1', onScan: () => {}, onPeers: () => {} })
    const t = b.join()
    await startGuest(t, { id: 'tel-1', name: 'Ana', onLost: () => {} })
    t.close() // el teléfono pierde la conexión sin despedirse
    expect(host.peers()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(host.peers()).toHaveLength(0)
    host.close()
  })

  it('dos teléfonos a la vez: cada uno recibe solo su confirmación', async () => {
    const b = bus()
    const scans: string[] = []
    startHost(b.join(), { name: 'Caja 1', onScan: (c, p) => scans.push(`${p.name}:${c}`), onPeers: () => {} })
    const g1 = await startGuest(b.join(), { id: 't1', name: 'Ana', onLost: () => {} })
    const g2 = await startGuest(b.join(), { id: 't2', name: 'Luis', onLost: () => {} })
    await Promise.all([g1.send('A1'), g2.send('B2')])
    expect(scans.sort()).toEqual(['Ana:A1', 'Luis:B2'])
  })
})

/**
 * Teléfono conectado a la computadora como lector.
 *
 * La computadora muestra un QR con «POSLINK1:<negocio>:<código>». El teléfono
 * lo lee y ambos se unen al canal privado «scan:<negocio>:<código>» (solo
 * usuarios del mismo negocio, verificado en la base de datos). Por ese canal
 * viajan los códigos leídos y avisos de conexión; nada se guarda.
 *
 * Mensajes:
 *   teléfono → computadora: join {id,name} · ping {id} · scan {id,msg,code} · bye {id}
 *   computadora → teléfono: hello {name,to?} · ack {to,msg}
 */
import { getSupabase } from '@/lib/supabase'
import { AppError } from '@/lib/errors'

export const LINK_PREFIX = 'POSLINK1'
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // sin 0/O ni 1/I para leerlo sin confusión
export const PING_MS = 15_000
export const PEER_TIMEOUT_MS = 45_000
export const ACK_TIMEOUT_MS = 6_000

export function newLinkCode(rand: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  return Array.from(rand(6), (b) => ALPHABET[b % ALPHABET.length]).join('')
}
export const linkTopic = (storeId: string, code: string) => `scan:${storeId}:${code}`
export const linkQrText = (storeId: string, code: string) => `${LINK_PREFIX}:${storeId}:${code}`

/** Lee el QR de enlace; null si no es un QR de conexión. */
export function parseLinkQr(text: string): { storeId: string; code: string } | null {
  const m = /^POSLINK1:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([A-Z2-9]{6})$/.exec(text.trim())
  return m ? { storeId: m[1]!, code: m[2]! } : null
}

// --- Transporte (canal en vivo; en pruebas, uno simulado) -------------------
export type Payload = Record<string, unknown>
export interface Transport {
  send: (event: string, payload: Payload) => void
  on: (event: string, cb: (payload: Payload) => void) => void
  close: () => void
}

export async function realtimeTransport(topic: string): Promise<Transport> {
  const supa = getSupabase()
  await supa.realtime.setAuth()
  const handlers = new Map<string, Array<(p: Payload) => void>>()
  const ch = supa.channel(topic, { config: { private: true, broadcast: { self: false } } })
  ch.on('broadcast', { event: '*' }, (m: { event: string; payload?: Payload }) => {
    for (const cb of handlers.get(m.event) ?? []) cb(m.payload ?? {})
  })
  // Si no se logra conectar, se cierra el canal (los reintentos no dejan canales abiertos).
  const fail = (reject: (e: Error) => void, e: Error) => { void supa.removeChannel(ch); reject(e) }
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => fail(reject, new AppError('No se pudo conectar. Revise el internet e intente de nuevo.')), 12_000)
    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') { clearTimeout(t); resolve() }
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        clearTimeout(t)
        fail(reject, new AppError('No se pudo conectar con el canal del lector. Revise el internet o vuelva a iniciar sesión.'))
      }
    })
  })
  return {
    send: (event, payload) => { void ch.send({ type: 'broadcast', event, payload }) },
    on: (event, cb) => { handlers.set(event, [...(handlers.get(event) ?? []), cb]) },
    close: () => { void supa.removeChannel(ch) },
  }
}

// --- Computadora -----------------------------------------------------------
export interface Peer { id: string; name: string; lastSeen: number; scans: number }

export interface Host { close: () => void; peers: () => Peer[] }

export function startHost(t: Transport, opts: {
  name: string
  onScan: (code: string, peer: Peer) => void
  onPeers: (peers: Peer[]) => void
  now?: () => number
}): Host {
  const now = opts.now ?? Date.now
  const peers = new Map<string, Peer>()
  const emit = () => opts.onPeers([...peers.values()])
  const touch = (id: unknown, name?: unknown) => {
    if (typeof id !== 'string' || !id) return null
    const p = peers.get(id) ?? { id, name: typeof name === 'string' && name ? name.slice(0, 60) : 'Teléfono', lastSeen: 0, scans: 0 }
    const isNew = !peers.has(id)
    p.lastSeen = now()
    peers.set(id, p)
    if (isNew) emit()
    return p
  }
  t.on('join', (p) => { if (touch(p.id, p.name)) t.send('hello', { name: opts.name, to: p.id }) })
  t.on('ping', (p) => { if (touch(p.id, p.name)) t.send('hello', { name: opts.name, to: p.id }) })
  t.on('scan', (p) => {
    const peer = touch(p.id, p.name)
    const code = typeof p.code === 'string' ? p.code.trim().slice(0, 120) : ''
    if (!peer || !code) return
    peer.scans += 1
    t.send('ack', { to: peer.id, msg: p.msg })
    opts.onScan(code, peer)
    emit()
  })
  t.on('bye', (p) => { if (typeof p.id === 'string' && peers.delete(p.id)) emit() })
  // Teléfonos que dejaron de avisar: desconectados.
  const sweep = setInterval(() => {
    let changed = false
    for (const [id, p] of peers) if (now() - p.lastSeen > PEER_TIMEOUT_MS) { peers.delete(id); changed = true }
    if (changed) emit()
  }, 5_000)
  t.send('hello', { name: opts.name }) // por si un teléfono ya estaba esperando
  return {
    peers: () => [...peers.values()],
    close: () => { clearInterval(sweep); t.close() },
  }
}

// --- Teléfono ---------------------------------------------------------------
export interface Guest {
  hostName: string
  /** Envía un código; se resuelve cuando la computadora confirma que lo recibió. */
  send: (code: string) => Promise<void>
  close: () => void
}

export function startGuest(t: Transport, opts: {
  id: string
  name: string
  onLost: () => void
  now?: () => number
  ackTimeoutMs?: number
}): Promise<Guest> {
  const now = opts.now ?? Date.now
  let hostName = ''
  let lastHello = 0
  let closed = false
  const waiting = new Map<string, () => void>()
  let ready: (() => void) | null = null
  t.on('hello', (p) => {
    if (p.to && p.to !== opts.id) return
    hostName = typeof p.name === 'string' && p.name ? p.name.slice(0, 60) : 'Computadora'
    lastHello = now()
    ready?.()
  })
  t.on('ack', (p) => {
    if (p.to !== opts.id || typeof p.msg !== 'string') return
    waiting.get(p.msg)?.()
    waiting.delete(p.msg)
  })
  const ping = setInterval(() => {
    t.send('ping', { id: opts.id, name: opts.name })
    if (!closed && lastHello && now() - lastHello > PEER_TIMEOUT_MS) { closed = true; clearInterval(ping); t.close(); opts.onLost() }
  }, PING_MS)
  const stop = () => { if (closed) return; closed = true; clearInterval(ping); t.send('bye', { id: opts.id }); t.close() }

  return new Promise<Guest>((resolve, reject) => {
    const timer = setTimeout(() => {
      stop()
      reject(new AppError('La computadora no respondió. Revise que tenga abierta la ventana «Conectar teléfono» y que ambos tengan internet.'))
    }, 10_000)
    ready = () => {
      ready = null
      clearTimeout(timer)
      resolve({
        get hostName() { return hostName },
        send: (code) => new Promise<void>((ok, fail) => {
          if (closed) { fail(new AppError('El teléfono ya no está conectado a la computadora.')); return }
          const msg = Math.random().toString(36).slice(2, 10)
          const t2 = setTimeout(() => { waiting.delete(msg); fail(new AppError('La computadora no confirmó. Revise el internet.')) }, opts.ackTimeoutMs ?? ACK_TIMEOUT_MS)
          waiting.set(msg, () => { clearTimeout(t2); ok() })
          t.send('scan', { id: opts.id, name: opts.name, msg, code })
        }),
        close: stop,
      })
    }
    t.send('join', { id: opts.id, name: opts.name })
  })
}

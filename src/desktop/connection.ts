/**
 * Estado real de la conexión con la nube.
 * navigator.onLine solo dice si hay red local; por eso además se consulta a Supabase
 * (endpoint público de salud) cada cierto tiempo y al volver la red.
 */
import { useSyncExternalStore } from 'react'
import { envResult } from '@/lib/env'
import { isDesktop } from './platform'
import { logConnection, setLocalSetting } from './localDb'

export type ConnectionState = 'online' | 'offline' | 'checking'

const CHECK_EVERY_MS = 30_000
const TIMEOUT_MS = 6_000
let state: ConnectionState = typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online'
const listeners = new Set<() => void>()
let timer: number | null = null
let started = false

let logged = false
function set(next: ConnectionState) {
  // La primera comprobación siempre se anota en la bitácora local.
  if (next === state && logged) return
  logged = true
  state = next
  listeners.forEach((l) => l())
  if (isDesktop() && next !== 'checking') {
    void logConnection(next === 'online')
    if (next === 'online') void setLocalSetting('ultima_conexion', new Date().toISOString())
  }
}

export async function checkConnection(): Promise<ConnectionState> {
  if (!navigator.onLine) { set('offline'); return state }
  if (!envResult.ok) return state
  const { VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key } = envResult.env
  const ctrl = new AbortController()
  const t = window.setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(`${url}/auth/v1/health`, {
      headers: { apikey: key }, signal: ctrl.signal, cache: 'no-store',
    })
    // Cualquier respuesta del servidor (incluso un error) significa que hay internet.
    set(res.status > 0 ? 'online' : 'offline')
  } catch {
    set('offline')
  } finally {
    window.clearTimeout(t)
  }
  return state
}

/** Empieza a vigilar la conexión (se llama al abrir el programa o al mostrar el aviso). */
export function startConnectionMonitor() {
  if (started) return
  started = true
  window.addEventListener('online', () => void checkConnection())
  window.addEventListener('offline', () => set('offline'))
  timer = window.setInterval(() => void checkConnection(), CHECK_EVERY_MS)
  void checkConnection()
}

function subscribe(l: () => void) {
  startConnectionMonitor()
  listeners.add(l)
  return () => { listeners.delete(l) }
}

/** Avisa cada vez que cambia el estado (para descargar al volver el internet). */
export function onConnectionChange(l: (s: ConnectionState) => void): () => void {
  const fn = () => l(state)
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export const getConnectionState = () => state

/** Para pruebas. */
export function _resetConnection() {
  if (timer) window.clearInterval(timer)
  timer = null; started = false; logged = false; state = 'online'; listeners.clear()
}

export const useConnection = () => useSyncExternalStore(subscribe, () => state, () => 'online' as ConnectionState)

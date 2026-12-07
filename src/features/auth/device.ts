/**
 * Equipo autorizado para el ingreso con código.
 * El token lo genera el servidor cuando un administrador entra con correo y
 * contraseña; aquí solo se guarda para pedir el panel de perfiles. En la base
 * de datos solo existe su hash, y el administrador puede retirarlo.
 */
export interface DeviceRecord {
  token: string
  storeId: string
  storeName: string
}

const KEY = 'pos.device'
const listeners = new Set<() => void>()

export function getDevice(): DeviceRecord | null {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as Partial<DeviceRecord>
    if (typeof v.token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v.token) && typeof v.storeId === 'string' && typeof v.storeName === 'string') {
      return { token: v.token, storeId: v.storeId, storeName: v.storeName }
    }
  } catch { /* valor dañado */ }
  return null
}

export function saveDevice(d: DeviceRecord) {
  window.localStorage.setItem(KEY, JSON.stringify(d))
  listeners.forEach((l) => l())
}

export function clearDevice() {
  window.localStorage.removeItem(KEY)
  listeners.forEach((l) => l())
}

export function onDeviceChange(l: () => void): () => void {
  listeners.add(l)
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) l() }
  window.addEventListener('storage', onStorage)
  return () => { listeners.delete(l); window.removeEventListener('storage', onStorage) }
}

/** Para esta sesión el administrador eligió no activar el panel en este equipo. */
const SKIP_KEY = 'pos.deviceSetupSkipped'
export const setupSkipped = () => window.sessionStorage.getItem(SKIP_KEY) === '1'
export const skipSetup = () => window.sessionStorage.setItem(SKIP_KEY, '1')

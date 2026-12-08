/**
 * Leer códigos con la cámara.
 * - App Android: lector nativo (rápido y preciso, lee QR y códigos de barras).
 * - Navegador con lector integrado (Chrome en Android): cámara + BarcodeDetector.
 * - Otros equipos: no hay cámara para escanear (se usa el lector USB o un teléfono conectado).
 */
import { isAndroid } from '@/desktop/platform'
import { AppError } from '@/lib/errors'

export type CameraKind = 'native' | 'web' | null

interface DetectorLike { detect: (src: CanvasImageSource) => Promise<Array<{ rawValue: string }>> }
type DetectorCtor = { new (opts?: { formats?: string[] }): DetectorLike; getSupportedFormats?: () => Promise<string[]> }

const webDetector = (): DetectorCtor | null => {
  const w = typeof window !== 'undefined' ? (window as unknown as { BarcodeDetector?: DetectorCtor }) : null
  return w?.BarcodeDetector ?? null
}

export function cameraKind(): CameraKind {
  if (isAndroid()) return 'native'
  if (webDetector() && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia) return 'web'
  return null
}

/** ¿Es un teléfono o tableta? (para decidir si conecta a una computadora o muestra el QR para conectar uno). */
export function isPhoneLike(): boolean {
  if (isAndroid()) return true
  if (typeof window === 'undefined') return false
  return window.matchMedia?.('(pointer: coarse)').matches === true && window.innerWidth < 1024
}

export class CameraDenied extends AppError {}

// --- Lector nativo (app Android) ----------------------------------------
const NATIVE_FORMATS = ['QR_CODE', 'EAN_13', 'EAN_8', 'UPC_A', 'UPC_E', 'CODE_128', 'CODE_39', 'CODE_93', 'ITF', 'CODABAR', 'DATA_MATRIX']

/** Abre la cámara y devuelve el primer código leído, o null si se canceló. */
export async function nativeScan(): Promise<string | null> {
  const m = await import('@tauri-apps/plugin-barcode-scanner')
  let perm = await m.checkPermissions()
  if (perm !== 'granted') perm = await m.requestPermissions()
  if (perm !== 'granted') throw new CameraDenied('La app no tiene permiso para usar la cámara. Actívelo en Ajustes › Aplicaciones › Sistema POS › Permisos.')
  try {
    const r = await m.scan({ windowed: true, formats: NATIVE_FORMATS as never[] })
    return r.content?.trim() || null
  } catch (e) {
    const msg = String((e as { message?: string })?.message ?? e)
    if (/cancel/i.test(msg)) return null
    throw new AppError(`No se pudo leer con la cámara. ${msg}`)
  }
}

export async function nativeCancel(): Promise<void> {
  try { await (await import('@tauri-apps/plugin-barcode-scanner')).cancel() } catch { /* ya estaba cerrada */ }
}

export async function openCameraSettings(): Promise<void> {
  try { await (await import('@tauri-apps/plugin-barcode-scanner')).openAppSettings() } catch { /* no disponible */ }
}

// --- Cámara del navegador -------------------------------------------------
export async function webDetectorFor(): Promise<DetectorLike> {
  const D = webDetector()
  if (!D) throw new AppError('Este navegador no puede leer códigos con la cámara.')
  const wanted = ['qr_code', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'data_matrix']
  const supported = (await D.getSupportedFormats?.()) ?? wanted
  return new D({ formats: wanted.filter((f) => supported.includes(f)) })
}

export async function openWebCamera(): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
  } catch (e) {
    const name = (e as { name?: string })?.name
    if (name === 'NotAllowedError') throw new CameraDenied('El navegador no tiene permiso para usar la cámara. Permítalo en el candado junto a la dirección.')
    throw new AppError('No se pudo abrir la cámara.')
  }
}

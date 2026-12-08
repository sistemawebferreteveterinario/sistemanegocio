/**
 * Leer códigos con la cámara (teléfono, tableta o cámara web).
 * La imagen de la cámara se lee en la propia página: se usa el lector integrado
 * del navegador si existe y, si no, un lector incluido en el programa (no
 * necesita internet). Así funciona igual en la app Android y en el navegador.
 */
import { isAndroid } from '@/desktop/platform'
import { AppError } from '@/lib/errors'

export type CameraKind = 'web' | null

interface DetectorLike { detect: (src: CanvasImageSource) => Promise<Array<{ rawValue: string }>> }
type DetectorCtor = { new (opts?: { formats?: string[] }): DetectorLike; getSupportedFormats?: () => Promise<string[]> }

const builtInDetector = (): DetectorCtor | null => {
  const w = typeof window !== 'undefined' ? (window as unknown as { BarcodeDetector?: DetectorCtor }) : null
  return w?.BarcodeDetector ?? null
}

export function cameraKind(): CameraKind {
  if (typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia) return 'web'
  return null
}

/** ¿Es un teléfono o tableta? (para decidir si conecta a una computadora o muestra el QR para conectar uno). */
export function isPhoneLike(): boolean {
  if (isAndroid()) return true
  if (typeof window === 'undefined') return false
  return window.matchMedia?.('(pointer: coarse)').matches === true && window.innerWidth < 1024
}

export class CameraDenied extends AppError {}

export async function openCameraSettings(): Promise<void> {
  try { await (await import('@tauri-apps/plugin-barcode-scanner')).openAppSettings() } catch { /* no disponible */ }
}

// --- Cámara del navegador -------------------------------------------------
const WANTED = ['qr_code', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'data_matrix']

export async function webDetectorFor(): Promise<DetectorLike> {
  const D = builtInDetector()
  if (D) {
    const supported = (await D.getSupportedFormats?.().catch(() => [] as string[])) ?? WANTED
    const formats = WANTED.filter((f) => supported.includes(f))
    if (formats.includes('qr_code') && formats.includes('ean_13')) return new D({ formats })
  }
  // Lector incluido en el programa (el archivo .wasm va dentro de la app, no se descarga de internet).
  const [{ BarcodeDetector, prepareZXingModule }, { default: wasmUrl }] = await Promise.all([
    import('barcode-detector/ponyfill'),
    import('zxing-wasm/reader/zxing_reader.wasm?url'),
  ])
  prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) }, fireImmediately: false })
  return new BarcodeDetector({ formats: WANTED as never[] }) as unknown as DetectorLike
}

/** Abre la cámara trasera. `photo`: pide más resolución (para fotos de producto). */
export async function openWebCamera(photo = false): Promise<MediaStream> {
  try {
    const video: MediaTrackConstraints = photo
      ? { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } }
      : { facingMode: { ideal: 'environment' } }
    return await navigator.mediaDevices.getUserMedia({ video, audio: false })
  } catch (e) {
    const name = (e as { name?: string })?.name
    if (name === 'NotAllowedError') {
      throw new CameraDenied(isAndroid()
        ? 'La app no tiene permiso para usar la cámara. Toque «Abrir ajustes» › Permisos › Cámara › Permitir.'
        : 'El navegador no tiene permiso para usar la cámara. Permítalo en el candado junto a la dirección.')
    }
    if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new AppError('No se encontró una cámara en este equipo.')
    throw new AppError('No se pudo abrir la cámara.')
  }
}

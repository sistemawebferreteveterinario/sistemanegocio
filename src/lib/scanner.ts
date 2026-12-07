/**
 * Detección de lectores de código de barras.
 *
 * Los lectores USB/Bluetooth funcionan como un teclado: «escriben» el código
 * muy rápido (unos milisegundos entre tecla y tecla) y terminan con Enter (o
 * Tab). Una persona tarda bastante más entre teclas. Con esa diferencia se
 * distingue un escaneo de lo que la persona escribe a mano.
 */

/** Tiempo máximo entre dos teclas de un mismo escaneo (ms). */
export const MAX_GAP_MS = 60
/** Largo mínimo de un código (igual que la base de datos). */
export const MIN_LENGTH = 4
export const MAX_LENGTH = 64

export interface ScanResult {
  code: string
  /** Milisegundos promedio entre teclas (diagnóstico). */
  avgGap: number
}

/**
 * Acumula teclas y decide si lo recibido fue un escaneo.
 * `key` es el `KeyboardEvent.key`; `time` en milisegundos.
 */
export class ScanDetector {
  private chars: string[] = []
  private times: number[] = []

  /** ¿Se está recibiendo una ráfaga rápida (posible escaneo en curso)? */
  get inBurst(): boolean {
    const n = this.times.length
    return n >= 2 && this.times[n - 1]! - this.times[n - 2]! <= MAX_GAP_MS
  }

  /** Cantidad de caracteres en el búfer. */
  get length(): number {
    return this.chars.length
  }

  reset() {
    this.chars = []
    this.times = []
  }

  /**
   * Procesa una tecla. Devuelve el escaneo cuando llega Enter/Tab al final de
   * una ráfaga válida; si no, null.
   */
  feed(key: string, time: number): ScanResult | null {
    const last = this.times[this.times.length - 1]
    if (key === 'Enter' || key === 'Tab') {
      const result = this.evaluate(time)
      this.reset()
      return result
    }
    if (key.length !== 1) return null // Shift, Control, flechas…: no cuentan
    // Pausa larga: empieza una lectura nueva.
    if (last !== undefined && time - last > MAX_GAP_MS) this.reset()
    if (this.chars.length >= MAX_LENGTH) this.reset()
    this.chars.push(key)
    this.times.push(time)
    return null
  }

  private evaluate(enterTime: number): ScanResult | null {
    const n = this.chars.length
    if (n < MIN_LENGTH) return null
    const last = this.times[n - 1]!
    if (enterTime - last > MAX_GAP_MS * 2) return null // Enter tecleado a mano después
    let total = 0
    for (let i = 1; i < n; i++) {
      const gap = this.times[i]! - this.times[i - 1]!
      if (gap > MAX_GAP_MS) return null
      total += gap
    }
    const avgGap = total / (n - 1)
    if (avgGap > 35) return null
    const code = normalizeCode(this.chars.join(''))
    return code ? { code, avgGap } : null
  }
}

/**
 * Limpia un código leído: quita espacios y caracteres de control. Algunos
 * lectores agregan prefijos; solo se aceptan letras, números y guiones
 * (lo mismo que permite la base de datos).
 */
export function normalizeCode(raw: string): string | null {
  const c = raw.trim()
  return /^[A-Za-z0-9-]{4,64}$/.test(c) ? c : null
}

/** «3*» o «3x» escrito antes de escanear: cantidad a agregar. */
export function parseMultiplier(text: string): number | null {
  const m = /^\s*(\d{1,4}(?:[.,]\d{1,4})?)\s*[*xX×]\s*$/.exec(text)
  if (!m) return null
  const n = Number(m[1]!.replace(',', '.'))
  return n > 0 ? n : null
}

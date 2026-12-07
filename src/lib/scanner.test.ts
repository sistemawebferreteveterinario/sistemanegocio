import { describe, expect, it } from 'vitest'
import { ScanDetector, normalizeCode, parseMultiplier } from './scanner'

/** Simula teclas: cada carácter a `gap` ms del anterior, y luego `end`. */
function type(det: ScanDetector, text: string, gap: number, start = 1000, end: string | null = 'Enter', endGap = gap) {
  let t = start
  let r = null
  for (const ch of text) { r = det.feed(ch, t); t += gap }
  if (end) r = det.feed(end, t - gap + endGap)
  return r
}

describe('detector de lector de código de barras', () => {
  it('reconoce un escaneo (teclas cada 5 ms + Enter)', () => {
    expect(type(new ScanDetector(), '7501234567890', 5)?.code).toBe('7501234567890')
  })
  it('acepta lectores que terminan con Tab', () => {
    expect(type(new ScanDetector(), 'ABC-123', 8, 0, 'Tab')?.code).toBe('ABC-123')
  })
  it('NO confunde a una persona escribiendo (120 ms entre teclas)', () => {
    expect(type(new ScanDetector(), '7501234567890', 120)).toBeNull()
  })
  it('NO toma como escaneo un Enter presionado a mano después', () => {
    expect(type(new ScanDetector(), '7501234567890', 5, 0, 'Enter', 400)).toBeNull()
  })
  it('códigos muy cortos no cuentan (menos de 4)', () => {
    expect(type(new ScanDetector(), '123', 5)).toBeNull()
  })
  it('una pausa larga empieza una lectura nueva: lo escrito antes no se mezcla', () => {
    const det = new ScanDetector()
    type(det, 'pollo', 150, 0, null)
    expect(type(det, '7409999000011', 4, 5000)?.code).toBe('7409999000011')
  })
  it('una pausa en medio del código invalida la lectura', () => {
    const det = new ScanDetector()
    type(det, '74099', 5, 0, null)
    expect(type(det, '99000011', 5, 1000)?.code).toBe('99000011')
  })
  it('teclas especiales (Shift) no rompen la lectura', () => {
    const det = new ScanDetector()
    let t = 0
    for (const k of ['Shift', 'A', 'Shift', 'B', '1', '2', '3']) { det.feed(k, t); t += 4 }
    expect(det.feed('Enter', t)?.code).toBe('AB123')
  })
  it('rechaza caracteres que la base de datos no admite', () => {
    expect(type(new ScanDetector(), 'ab cd/12', 5)).toBeNull()
  })
})

describe('utilidades', () => {
  it('normaliza el código', () => {
    expect(normalizeCode('  7501234567890 ')).toBe('7501234567890')
    expect(normalizeCode('12')).toBeNull()
    expect(normalizeCode('x'.repeat(65))).toBeNull()
  })
  it('cantidad antes del escaneo: «3*», «2x», «1.5*»', () => {
    expect(parseMultiplier('3*')).toBe(3)
    expect(parseMultiplier(' 2x')).toBe(2)
    expect(parseMultiplier('1,5*')).toBe(1.5)
    expect(parseMultiplier('0*')).toBeNull()
    expect(parseMultiplier('pollo')).toBeNull()
    expect(parseMultiplier('')).toBeNull()
  })
})

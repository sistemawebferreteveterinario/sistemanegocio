/**
 * Generador de comandos ESC/POS para impresoras térmicas de tickets
 * (Epson, Xprinter, Bixolon, 3nStar y compatibles).
 *
 * Solo arma bytes; el envío a la impresora lo hace el programa de escritorio
 * (printer.rs). Usa la fuente A: 32 columnas en 58 mm y 48 (o 42) en 80 mm.
 */

export type PaperKey = '58' | '80' | '80-42'
export interface Paper { cols: number; dots: number }
export const PAPERS: Record<PaperKey, Paper & { label: string }> = {
  '58': { cols: 32, dots: 384, label: '58 mm (32 letras por línea)' },
  '80': { cols: 48, dots: 576, label: '80 mm (48 letras por línea)' },
  '80-42': { cols: 42, dots: 512, label: '80 mm (42 letras por línea, algunos modelos)' },
}

const ESC = 0x1b
const GS = 0x1d

// Página de códigos PC850 (ESC t 2): la que traen casi todas las térmicas con acentos del español.
const CP850: Record<string, number> = {
  '\u00c7': 0x80, 'ü': 0x81, 'é': 0x82, 'â': 0x83, 'ä': 0x84, 'à': 0x85, 'ç': 0x87, 'ê': 0x88, 'ë': 0x89, 'è': 0x8a,
  'ï': 0x8b, 'î': 0x8c, 'ì': 0x8d, 'Ä': 0x8e, 'É': 0x90, 'ô': 0x93, 'ö': 0x94, 'ò': 0x95, 'û': 0x96, 'ù': 0x97,
  'Ö': 0x99, 'Ü': 0x9a, '£': 0x9c, '×': 0x9e, 'á': 0xa0, 'í': 0xa1, 'ó': 0xa2, 'ú': 0xa3, 'ñ': 0xa4, 'Ñ': 0xa5,
  'ª': 0xa6, 'º': 0xa7, '¿': 0xa8, '½': 0xab, '¼': 0xac, '¡': 0xad, '«': 0xae, '»': 0xaf, 'Á': 0xb5, 'Â': 0xb6,
  'À': 0xb7, '©': 0xb8, '¢': 0xbd, '¥': 0xbe, 'Ê': 0xd2, 'Ë': 0xd3, 'È': 0xd4, 'Í': 0xd6, 'Î': 0xd7, 'Ï': 0xd8,
  'Ó': 0xe0, 'Ô': 0xe2, 'Ò': 0xe3, 'Ú': 0xe9, 'Û': 0xea, 'Ù': 0xeb, '¾': 0xf3, '°': 0xf8, '·': 0xfa, '€': 0xd5,
}
// Sin acentos (impresoras sin PC850): ½ → 1/2, ñ → n, etc.
const PLAIN: Record<string, string> = { '½': '1/2', '¼': '1/4', '¾': '3/4', '·': '-', '×': 'x', '°': 'o', '¿': '?', '¡': '!', '«': '"', '»': '"', '€': 'EUR', '–': '-', '—': '-', '…': '...', '“': '"', '”': '"', '‘': "'", '’': "'" }

/** Espacios especiales (los que usa el formato de fechas) → espacio normal. */
const normalize = (s: string) => s.replace(/[\u00a0\u202f\u2007\u2009]/g, ' ').replace(/[\r\t]/g, ' ')

/** Texto a bytes de la impresora. Con `accents` usa PC850; si no, quita las tildes. */
export function encodeText(text: string, accents: boolean): number[] {
  const out: number[] = []
  for (const ch of normalize(text)) {
    const code = ch.codePointAt(0) as number
    if (code === 0x0a) { out.push(code); continue }
    if (code >= 0x20 && code < 0x7f) { out.push(code); continue }
    if (accents && CP850[ch] !== undefined) { out.push(CP850[ch]); continue }
    const plain = PLAIN[ch] ?? ch.normalize('NFD').replace(/[̀-ͯ]/g, '')
    for (const c of plain) {
      const k = c.codePointAt(0) as number
      out.push(k >= 0x20 && k < 0x7f ? k : 0x3f)
    }
  }
  return out
}

/** Largo visible de un texto en la impresora (½ sin acentos ocupa 3). */
const width = (s: string, accents: boolean) => encodeText(s, accents).length

/** Parte un texto en renglones de `cols` letras, sin cortar palabras si se puede. */
export function wrap(text: string, cols: number): string[] {
  const lines: string[] = []
  for (const para of normalize(text).split('\n')) {
    let cur = ''
    for (const word of para.split(/ +/)) {
      if (!word) continue
      if (!cur) cur = word
      else if (cur.length + 1 + word.length <= cols) cur += ` ${word}`
      else { lines.push(cur); cur = word }
      while (cur.length > cols) { lines.push(cur.slice(0, cols)); cur = cur.slice(cols) }
    }
    lines.push(cur)
  }
  return lines
}

/** Forma de mandar el logo a la impresora. */
export type LogoMode = 'columns' | 'raster'

export interface Raster { width: number; height: number; data: Uint8Array }

/**
 * Imagen (RGBA) a puntos blanco y negro para la impresora, con difuminado
 * Floyd–Steinberg para que los grises del logo se vean. Lo transparente es blanco.
 */
export function toRaster(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Raster {
  const bw = Math.ceil(w / 8) * 8
  const gray = new Float32Array(bw * h).fill(255)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const a = (rgba[i + 3] ?? 255) / 255
      const lum = 0.299 * (rgba[i] ?? 255) + 0.587 * (rgba[i + 1] ?? 255) + 0.114 * (rgba[i + 2] ?? 255)
      gray[y * bw + x] = lum * a + 255 * (1 - a)
    }
  }
  const data = new Uint8Array((bw / 8) * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < bw; x++) {
      const i = y * bw + x
      const old = gray[i]!
      const black = old < 128
      if (black) data[y * (bw / 8) + (x >> 3)]! |= 0x80 >> (x & 7)
      const err = old - (black ? 0 : 255)
      const add = (j: number, f: number) => { gray[j] = gray[j]! + err * f }
      if (x + 1 < bw) add(i + 1, 7 / 16)
      if (y + 1 < h) {
        if (x > 0) add(i + bw - 1, 3 / 16)
        add(i + bw, 5 / 16)
        if (x + 1 < bw) add(i + bw + 1, 1 / 16)
      }
    }
  }
  return { width: bw, height: h, data }
}

export class EscPos {
  private out: number[] = []
  readonly paper: Paper
  readonly accents: boolean
  constructor(paper: Paper, accents = true) {
    this.paper = paper
    this.accents = accents
    this.out.push(ESC, 0x40) // reiniciar
    if (accents) this.out.push(ESC, 0x74, 2) // página de códigos PC850
  }
  get cols() { return this.paper.cols }
  raw(...b: number[]) { this.out.push(...b); return this }
  align(a: 'left' | 'center' | 'right') { return this.raw(ESC, 0x61, a === 'left' ? 0 : a === 'center' ? 1 : 2) }
  bold(on = true) { return this.raw(ESC, 0x45, on ? 1 : 0) }
  /** Letra doble (alto y/o ancho). */
  size(double: 'none' | 'height' | 'both') { return this.raw(GS, 0x21, double === 'both' ? 0x11 : double === 'height' ? 0x01 : 0x00) }
  text(s: string) { this.out.push(...encodeText(s, this.accents)); return this }
  line(s = '') { return this.text(s).raw(0x0a) }
  /** Texto largo partido en renglones. */
  para(s: string, cols = this.cols) { for (const l of wrap(s, cols)) this.line(l); return this }
  sep(ch = '-') { return this.line(ch.repeat(this.cols)) }
  /** Etiqueta a la izquierda y valor a la derecha; si no cabe, la etiqueta baja de renglón. */
  pair(label: string, value: string, cols = this.cols) {
    const vw = width(value, this.accents)
    const room = cols - vw - 1
    const lines = room >= 4 ? wrap(label, room) : [...wrap(label, cols), '']
    const last = lines.pop() as string
    for (const l of lines) this.line(l)
    return this.line(last + ' '.repeat(Math.max(1, cols - width(last, this.accents) - vw)) + value)
  }
  feed(n = 1) { return this.raw(ESC, 0x64, Math.max(0, Math.min(n, 10))) }
  /** Avanza el papel y corta (corte parcial; las que no cortan lo ignoran). */
  cut() { return this.feed(4).raw(GS, 0x56, 0x42, 0) }
  /** Pulso para abrir la gaveta de dinero conectada a la impresora (pin 2). */
  drawer() { return this.raw(ESC, 0x70, 0, 25, 250) }
  /**
   * Imagen en puntos.
   *  - 'columns' (ESC *, 24 puntos): la entienden casi todas las térmicas, incluidas
   *    las que imprimen letras raras con GS v 0. Es la forma predeterminada.
   *  - 'raster' (GS v 0): más rápida, en franjas para no llenar la memoria.
   */
  image(r: Raster, mode: LogoMode = 'columns') {
    const bpr = r.width / 8
    if (mode === 'raster') {
      for (let y = 0; y < r.height; y += 128) {
        const h = Math.min(128, r.height - y)
        this.raw(GS, 0x76, 0x30, 0, bpr & 0xff, bpr >> 8, h & 0xff, h >> 8)
        const chunk = r.data.subarray(y * bpr, (y + h) * bpr)
        for (const b of chunk) this.out.push(b)
      }
      return this
    }
    const dot = (x: number, y: number) => (y < r.height && (r.data[y * bpr + (x >> 3)]! & (0x80 >> (x & 7))) !== 0)
    this.raw(ESC, 0x33, 24) // renglón de 24 puntos: las franjas quedan pegadas
    for (let y = 0; y < r.height; y += 24) {
      this.raw(ESC, 0x2a, 33, r.width & 0xff, r.width >> 8)
      for (let x = 0; x < r.width; x++) {
        for (let k = 0; k < 3; k++) {
          let b = 0
          for (let bit = 0; bit < 8; bit++) if (dot(x, y + k * 8 + bit)) b |= 0x80 >> bit
          this.out.push(b)
        }
      }
      this.out.push(0x0a)
    }
    return this.raw(ESC, 0x32) // renglón normal
  }
  bytes() { return Uint8Array.from(this.out) }
}

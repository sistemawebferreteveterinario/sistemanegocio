/**
 * «Mejorar imagen» automático, sin internet y sin inteligencia artificial:
 *  1. Balance de blancos (quita el tono amarillento o azulado de la luz del local)
 *     y contraste (quita lo opaco), con límites para no cambiar los colores reales.
 *  2. Brillo: aclara u oscurece los tonos medios si la foto quedó oscura o lavada.
 *  3. Un poco más de color.
 *  4. Nitidez suave (las letras de la etiqueta se leen mejor).
 * Trabaja sobre los píxeles RGBA (ImageData.data) y los modifica en el lugar.
 */

const clamp255 = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v)

/** Valor del histograma bajo el cual queda la fracción `p` de los píxeles. */
function percentile(hist: Uint32Array, total: number, p: number): number {
  const target = total * p
  let acc = 0
  for (let i = 0; i < 256; i++) { acc += hist[i]!; if (acc >= target) return i }
  return 255
}

export interface EnhanceInfo { stretched: boolean; gamma: number }

export function autoEnhance(px: Uint8ClampedArray, width: number, height: number): EnhanceInfo {
  const n = width * height
  if (n === 0) return { stretched: false, gamma: 1 }
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)]
  for (let i = 0; i < px.length; i += 4) { hist[0]![px[i]!]!++; hist[1]![px[i + 1]!]!++; hist[2]![px[i + 2]!]!++ }

  // 1a. Balance de blancos: lo más claro de la foto (etiqueta, tapa) debe verse blanco.
  //     Se toma el 5 % de píxeles más claros y se iguala su color, con límites para
  //     no teñir fotos donde no hay nada blanco.
  const lumHist = new Uint32Array(256)
  for (let i = 0; i < px.length; i += 4) lumHist[(px[i]! * 77 + px[i + 1]! * 150 + px[i + 2]! * 29) >> 8]!++
  const brightCut = percentile(lumHist, n, 0.95)
  let sr = 0, sg = 0, sb = 0, cnt = 0
  for (let i = 0; i < px.length; i += 4) {
    if (((px[i]! * 77 + px[i + 1]! * 150 + px[i + 2]! * 29) >> 8) >= brightCut) { sr += px[i]!; sg += px[i + 1]!; sb += px[i + 2]!; cnt++ }
  }
  const ref = cnt ? [sr / cnt, sg / cnt, sb / cnt] : [1, 1, 1]
  const refMean = (ref[0]! + ref[1]! + ref[2]!) / 3
  const gain = ref.map((v) => Math.min(1.3, Math.max(0.8, v > 0 ? refMean / v : 1)))

  // 1b. Contraste: el mismo estiramiento para los tres colores (no cambia los tonos).
  //     Como máximo ×1,6, para que una foto de poco contraste no se vuelva negra.
  let lo = percentile(lumHist, n, 0.005), hi = percentile(lumHist, n, 0.995)
  if (hi - lo < 160) { const mid = (lo + hi) / 2; lo = Math.max(0, mid - 80); hi = Math.min(255, mid + 80) }
  const range = hi - lo
  const stretched = range >= 24 && range < 245
  const luts = [0, 1, 2].map((c) => {
    const l = new Float32Array(256)
    for (let v = 0; v < 256; v++) {
      const balanced = v * gain[c]!
      l[v] = clamp255(range >= 24 ? ((balanced - lo) * 255) / range : balanced)
    }
    return l
  })

  // 2. Brillo de los tonos medios según la luz promedio tras los niveles.
  let sum = 0
  for (let c = 0; c < 3; c++) for (let v = 0; v < 256; v++) sum += hist[c]![v]! * luts[c]![v]!
  const mean = Math.min(0.95, Math.max(0.05, sum / (3 * n) / 255))
  // Exponente que llevaría el promedio a 0,5 (exp < 1 aclara, > 1 oscurece); se aplica a medias.
  const raw = Math.log(0.5) / Math.log(mean)
  const exp = Math.min(1.4, Math.max(0.65, 1 + (raw - 1) * 0.6))
  const gamma = 1 / exp
  const lut8 = luts.map((l) => {
    const out = new Uint8ClampedArray(256)
    for (let v = 0; v < 256; v++) out[v] = 255 * Math.pow(l[v]! / 255, exp)
    return out
  })

  // 3. Aplicar niveles + brillo y subir un poco el color.
  const SAT = 1.08
  for (let i = 0; i < px.length; i += 4) {
    const r = lut8[0]![px[i]!]!, g = lut8[1]![px[i + 1]!]!, b = lut8[2]![px[i + 2]!]!
    const y = 0.299 * r + 0.587 * g + 0.114 * b
    px[i] = clamp255(y + (r - y) * SAT)
    px[i + 1] = clamp255(y + (g - y) * SAT)
    px[i + 2] = clamp255(y + (b - y) * SAT)
  }

  // 4. Nitidez suave: original + 0,5 × (original − desenfoque 3×3).
  sharpen(px, width, height, 0.5)
  return { stretched, gamma }
}

export function sharpen(px: Uint8ClampedArray, w: number, h: number, amount: number): void {
  if (w < 3 || h < 3) return
  const src = new Uint8ClampedArray(px)
  const row = w * 4
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * row + x * 4
      for (let c = 0; c < 3; c++) {
        const k = i + c
        const blur = (src[k - row - 4]! + src[k - row]! + src[k - row + 4]! + src[k - 4]! + src[k]! + src[k + 4]! + src[k + row - 4]! + src[k + row]! + src[k + row + 4]!) / 9
        px[k] = clamp255(src[k]! + amount * (src[k]! - blur))
      }
    }
  }
}

/** Medidas al girar y recortar: el recorte cuadrado toma el centro. */
export function cropRect(w: number, h: number, square: boolean): { sx: number; sy: number; sw: number; sh: number } {
  if (!square) return { sx: 0, sy: 0, sw: w, sh: h }
  const s = Math.min(w, h)
  return { sx: Math.round((w - s) / 2), sy: Math.round((h - s) / 2), sw: s, sh: s }
}

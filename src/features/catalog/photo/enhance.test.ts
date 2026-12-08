import { describe, expect, it } from 'vitest'
import { autoEnhance, cropRect, sharpen } from './enhance'

const img = (w: number, h: number, f: (x: number, y: number) => [number, number, number]) => {
  const px = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = f(x, y); const i = (y * w + x) * 4; px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255 }
  return px
}
const avg = (px: Uint8ClampedArray, c: number) => { let s = 0; for (let i = c; i < px.length; i += 4) s += px[i]!; return s / (px.length / 4) }

describe('Mejorar imagen', () => {
  it('foto opaca y oscura: gana contraste y luz', () => {
    const px = img(40, 40, (x) => { const v = 60 + x; return [v, v, v] }) // 60..99
    autoEnhance(px, 40, 40)
    let min = 255, max = 0
    for (let i = 0; i < px.length; i += 4) { min = Math.min(min, px[i]!); max = Math.max(max, px[i]!) }
    expect(max - min).toBeGreaterThan(55) // antes 39: más contraste, sin exagerar
    expect(avg(px, 0)).toBeGreaterThan(100)
  })

  it('luz amarillenta: los canales quedan parejos (blanco neutro)', () => {
    const px = img(40, 40, (x) => { const v = x * 5; return [Math.min(255, v + 40), Math.min(255, v + 30), v * 0.7] })
    const before = avg(px, 2) / avg(px, 0)
    autoEnhance(px, 40, 40)
    const after = avg(px, 2) / avg(px, 0)
    expect(after).toBeGreaterThan(before + 0.1) // el azul se acerca al rojo: menos amarillo
  })

  it('no cambia la transparencia ni falla con imagen vacía', () => {
    const px = img(10, 10, () => [120, 130, 140])
    autoEnhance(px, 10, 10)
    for (let i = 3; i < px.length; i += 4) expect(px[i]).toBe(255)
    expect(autoEnhance(new Uint8ClampedArray(0), 0, 0)).toEqual({ stretched: false, gamma: 1 })
  })

  it('nitidez: un borde queda más marcado, una zona lisa no cambia', () => {
    const px = img(6, 6, (x) => (x < 3 ? [100, 100, 100] : [150, 150, 150]))
    sharpen(px, 6, 6, 0.5)
    const at = (x: number, y: number) => px[(y * 6 + x) * 4]!
    expect(at(2, 2)).toBeLessThan(100)
    expect(at(3, 2)).toBeGreaterThan(150)
    const flat = img(5, 5, () => [80, 80, 80]); sharpen(flat, 5, 5, 0.5)
    expect(flat[(2 * 5 + 2) * 4]).toBe(80)
  })

  it('recorte cuadrado al centro', () => {
    expect(cropRect(1600, 1200, true)).toEqual({ sx: 200, sy: 0, sw: 1200, sh: 1200 })
    expect(cropRect(900, 1600, true)).toEqual({ sx: 0, sy: 350, sw: 900, sh: 900 })
    expect(cropRect(900, 1600, false)).toEqual({ sx: 0, sy: 0, sw: 900, sh: 1600 })
  })
})

describe('Mejorar imagen: brillo', () => {
  it('foto oscura se aclara y foto muy clara se oscurece un poco', () => {
    const dark = img(30, 30, (x) => { const v = 10 + x * 3; return [v, v, v] })
    const before = avg(dark, 0); autoEnhance(dark, 30, 30)
    expect(avg(dark, 0)).toBeGreaterThan(before * 1.3)
    const light = img(30, 30, (x) => { const v = 170 + x * 2; return [v, v, v] })
    const info = autoEnhance(light, 30, 30)
    expect(info.gamma).toBeLessThan(1)
  })
})

describe('Mejorar imagen sin teñir', () => {
  it('un fondo café parejo no se vuelve rojo', () => {
    const px = img(40, 40, (x, y) => (x > 10 && x < 30 && y > 10 && y < 30 ? [235, 225, 200] : [110, 85, 55]))
    autoEnhance(px, 40, 40)
    const i = (2 * 40 + 2) * 4
    const [r, g, b] = [px[i]!, px[i + 1]!, px[i + 2]!]
    expect(r - g).toBeLessThan(60)
    expect(g - b).toBeLessThan(60)
  })
})

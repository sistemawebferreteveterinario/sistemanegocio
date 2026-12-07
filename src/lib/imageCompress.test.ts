import { describe, expect, it } from 'vitest'
import { fitWithin, formatBytes, thumbPathOf } from './imageCompress'

describe('compresión de imágenes', () => {
  it('reduce manteniendo la proporción', () => {
    expect(fitWithin(4000, 3000, 800)).toEqual({ width: 800, height: 600 })
    expect(fitWithin(3000, 4000, 800)).toEqual({ width: 600, height: 800 })
  })
  it('no agranda imágenes pequeñas', () => {
    expect(fitWithin(300, 200, 800)).toEqual({ width: 300, height: 200 })
  })
  it('ruta de la miniatura', () => {
    expect(thumbPathOf('s/p/abc.webp')).toBe('s/p/abc.thumb.webp')
    expect(thumbPathOf('s/p/abc.jpg')).toBe('s/p/abc.thumb.jpg')
  })
  it('tamaños legibles', () => {
    expect(formatBytes(85 * 1024)).toBe('85 KB')
    expect(formatBytes(5.4 * 1024 * 1024)).toBe('5.4 MB')
  })
})

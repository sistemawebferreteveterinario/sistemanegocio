/**
 * Compresión de imágenes en el navegador, antes de subirlas.
 * Una foto de teléfono (3–8 MB) queda en ~40–120 KB: se reduce el tamaño a
 * un máximo de 800 px por lado y se guarda en WebP (o JPEG si el navegador
 * no sabe generar WebP). Además se genera una miniatura de 200 px para las
 * listas, que pesa unos pocos KB.
 */

/** Tamaño máximo de la foto original que se acepta (antes de comprimir). */
export const MAX_INPUT_BYTES = 25 * 1024 * 1024
/** Límite de cada archivo ya comprimido (el bucket rechaza más). */
export const MAX_OUTPUT_BYTES = 500 * 1024

export interface CompressedImage {
  main: Blob
  thumb: Blob
  type: 'image/webp' | 'image/jpeg'
  ext: 'webp' | 'jpg'
  width: number
  height: number
}

/** Medidas finales manteniendo la proporción, sin agrandar. */
export function fitWithin(w: number, h: number, maxSide: number): { width: number; height: number } {
  if (w <= 0 || h <= 0) return { width: 0, height: 0 }
  const scale = Math.min(1, maxSide / Math.max(w, h))
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) }
}

async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' })
    } catch { /* se intenta con <img> */ }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.decoding = 'async'
    img.src = url
    await img.decode()
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality))
}

async function render(src: ImageBitmap | HTMLImageElement, maxSide: number, quality: number, prefer: 'image/webp' | 'image/jpeg') {
  const sw = 'naturalWidth' in src ? src.naturalWidth : src.width
  const sh = 'naturalHeight' in src ? src.naturalHeight : src.height
  const { width, height } = fitWithin(sw, sh, maxSide)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  if (prefer === 'image/jpeg') { ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, width, height) } // JPEG no tiene transparencia
  ctx.drawImage(src, 0, 0, width, height)
  let blob = await toBlob(canvas, prefer, quality)
  // Algunos navegadores antiguos devuelven PNG cuando no saben WebP.
  if (!blob || blob.type !== prefer) return null
  // Si aún pesa mucho, se baja la calidad (rara vez hace falta).
  for (let q = quality - 0.1; blob.size > MAX_OUTPUT_BYTES && q >= 0.4; q -= 0.1) {
    const smaller = await toBlob(canvas, prefer, q)
    if (smaller) blob = smaller
  }
  return { blob, width, height }
}

export class ImageError extends Error {}

/** Comprime una imagen elegida por el usuario. Lanza ImageError con un mensaje claro. */
export async function compressImage(file: File, opts: { maxSide?: number; thumbSide?: number; quality?: number } = {}): Promise<CompressedImage> {
  const { maxSide = 800, thumbSide = 200, quality = 0.8 } = opts
  if (!file.type.startsWith('image/')) throw new ImageError('El archivo no es una imagen. Use una foto JPG, PNG o WEBP.')
  if (file.size > MAX_INPUT_BYTES) throw new ImageError('La foto es demasiado grande (más de 25 MB).')
  let src: ImageBitmap | HTMLImageElement
  try {
    src = await decode(file)
  } catch {
    throw new ImageError('No se pudo leer la imagen. Use una foto JPG, PNG o WEBP (las fotos HEIC del iPhone: compártalas como JPG).')
  }
  try {
    for (const type of ['image/webp', 'image/jpeg'] as const) {
      const main = await render(src, maxSide, quality, type)
      if (!main) continue
      const thumb = await render(src, thumbSide, 0.72, type)
      if (!thumb) continue
      if (main.blob.size > MAX_OUTPUT_BYTES) throw new ImageError('La imagen sigue pesando mucho después de comprimirla. Pruebe con otra foto.')
      return { main: main.blob, thumb: thumb.blob, type, ext: type === 'image/webp' ? 'webp' : 'jpg', width: main.width, height: main.height }
    }
    throw new ImageError('Este navegador no puede preparar la imagen. Actualícelo o use otro navegador.')
  } finally {
    if ('close' in src) src.close()
  }
}

/** Ruta de la miniatura a partir de la ruta de la imagen principal. */
export const thumbPathOf = (path: string) => path.replace(/(\.[a-z0-9]+)$/i, '.thumb$1')

/** «1.2 MB», «85 KB» */
export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(n / 1024))} KB`
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Camera, Crop, Eye, ImagePlus, RotateCw, Sparkles, XCircle } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Spinner } from '@/components/ui/Spinner'
import { cn } from '@/lib/cn'
import { toUserMessage } from '@/lib/errors'
import { openWebCamera } from '@/features/scanner/camera'
import { autoEnhance, cropRect } from './enhance'

const MAX_SIDE = 1600

/** Imagen de trabajo: lienzo con la foto achicada a 1600 px como máximo. */
function toCanvas(src: CanvasImageSource, w: number, h: number): HTMLCanvasElement {
  const k = Math.min(1, MAX_SIDE / Math.max(w, h))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k))
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height)
  return c
}

async function fileToCanvas(file: File): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null)
  if (!bmp) throw new Error('No se pudo abrir la imagen.')
  try { return toCanvas(bmp, bmp.width, bmp.height) } finally { bmp.close() }
}

/** Aplica giro, recorte y mejora; devuelve un lienzo nuevo. */
function render(base: HTMLCanvasElement, rot: number, square: boolean, enhance: boolean): HTMLCanvasElement {
  const { sx, sy, sw, sh } = cropRect(base.width, base.height, square)
  const side = rot % 180 !== 0
  const out = document.createElement('canvas')
  out.width = side ? sh : sw; out.height = side ? sw : sh
  const ctx = out.getContext('2d', { willReadFrequently: true })!
  ctx.translate(out.width / 2, out.height / 2)
  ctx.rotate((rot * Math.PI) / 180)
  ctx.drawImage(base, sx, sy, sw, sh, -sw / 2, -sh / 2, sw, sh)
  if (enhance) {
    const data = ctx.getImageData(0, 0, out.width, out.height)
    autoEnhance(data.data, out.width, out.height)
    ctx.putImageData(data, 0, 0)
  }
  return out
}

/**
 * Foto del producto: tomarla con la cámara (o elegir una) y arreglarla antes
 * de guardarla: «Mejorar imagen», girar y recortar al centro.
 */
export function PhotoDialog({ initial, onClose, onDone }: {
  /** Foto ya elegida para editarla; sin ella se abre la cámara. */
  initial: File | null
  onClose: () => void
  onDone: (file: File) => void
}) {
  const [base, setBase] = useState<HTMLCanvasElement | null>(null)
  const [step, setStep] = useState<'camera' | 'edit'>(initial ? 'edit' : 'camera')
  const [error, setError] = useState<string | null>(null)
  const [rot, setRot] = useState(0)
  const [square, setSquare] = useState(false)
  const [enhance, setEnhance] = useState(false)
  const [peek, setPeek] = useState(false)
  const [saving, setSaving] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const pick = useRef<HTMLInputElement>(null)

  const stopCamera = useCallback(() => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null }, [])

  const load = useCallback(async (file: File) => {
    try { setBase(await fileToCanvas(file)); setRot(0); setSquare(false); setEnhance(false); setStep('edit'); setError(null) }
    catch (e) { setError(toUserMessage(e)) }
  }, [])

  useEffect(() => {
    if (!initial) return
    let alive = true
    fileToCanvas(initial).then((c) => { if (alive) setBase(c) }, (e: unknown) => { if (alive) setError(toUserMessage(e)) })
    return () => { alive = false }
  }, [initial])

  // Cámara en vivo.
  useEffect(() => {
    if (step !== 'camera') return
    let alive = true
    void (async () => {
      try {
        const s = await openWebCamera(true)
        if (!alive) { s.getTracks().forEach((t) => t.stop()); return }
        stream.current = s
        if (video.current) { video.current.srcObject = s; await video.current.play().catch(() => {}) }
      } catch (e) { if (alive) setError(toUserMessage(e)) }
    })()
    return () => { alive = false; stopCamera() }
  }, [step, stopCamera])

  // Vista previa con los ajustes elegidos.
  const preview = useMemo(() => (base ? render(base, rot, square, enhance && !peek).toDataURL('image/jpeg', 0.85) : null), [base, rot, square, enhance, peek])

  const shoot = () => {
    const v = video.current
    if (!v || v.readyState < 2 || !v.videoWidth) return
    setBase(toCanvas(v, v.videoWidth, v.videoHeight))
    stopCamera()
    setRot(0); setSquare(false); setEnhance(false); setStep('edit')
  }

  const save = async () => {
    if (!base) return
    setSaving(true)
    try {
      const c = render(base, rot, square, enhance)
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.9))
      if (!blob) throw new Error('No se pudo preparar la foto.')
      onDone(new File([blob], `foto-${Date.now()}.jpg`, { type: 'image/jpeg' }))
    } catch (e) { setError(toUserMessage(e)); setSaving(false) }
  }

  const footer = step === 'camera'
    ? <Button variant="secondary" onClick={onClose}>Cancelar</Button>
    : <>
        <Button variant="secondary" onClick={() => { setBase(null); setError(null); setStep('camera') }} icon={<Camera className="size-4" />}>Tomar otra</Button>
        <Button onClick={() => void save()} loading={saving} disabled={!base} data-testid="photo-use">Usar esta foto</Button>
      </>

  return (
    <Dialog open onClose={onClose} size="lg" title={step === 'camera' ? 'Tomar foto del producto' : 'Revisar la foto'} footer={footer}>
      <input ref={pick} type="file" accept="image/*" className="hidden" aria-label="Elegir foto de la galería"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) { stopCamera(); void load(f) } e.target.value = '' }} />
      <div className="space-y-3" data-testid="photo-dialog">
        {error && <p className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-800"><XCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{error}</p>}
        {step === 'camera' ? (
          <>
            <div className="relative grid aspect-[4/3] place-items-center overflow-hidden rounded-xl bg-black">
              <video ref={video} className="size-full object-cover" muted playsInline />
              <div className="pointer-events-none absolute inset-[12%] rounded-2xl border-2 border-white/70" aria-hidden="true" />
            </div>
            <p className="text-center text-sm text-gray-600">Ponga el producto dentro del recuadro, con buena luz y sin brillo de frente.</p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button className="flex-1" size="lg" icon={<Camera className="size-5" />} onClick={shoot} data-testid="photo-shoot">Tomar foto</Button>
              <Button className="sm:w-auto" variant="secondary" size="lg" icon={<ImagePlus className="size-5" />} onClick={() => pick.current?.click()}>Elegir de la galería</Button>
            </div>
          </>
        ) : (
          <>
            <div className="relative grid aspect-[4/3] place-items-center overflow-hidden rounded-xl bg-mist">
              {preview ? <img src={preview} alt="Foto del producto" className="size-full object-contain" data-testid="photo-preview" /> : <Spinner className="size-6" />}
              {enhance && peek && <span className="absolute left-2 top-2 rounded-md bg-ink/80 px-2 py-1 text-xs font-semibold text-white">Original</span>}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <button type="button" onClick={() => setEnhance((v) => !v)} aria-pressed={enhance} data-testid="photo-enhance"
                className={cn('col-span-2 flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold', enhance ? 'border-brand bg-brand text-ink' : 'border-line bg-white hover:bg-mist')}>
                <Sparkles className="size-4" aria-hidden="true" /> {enhance ? 'Mejorada ✓' : 'Mejorar imagen'}
              </button>
              <button type="button" onClick={() => setRot((r) => (r + 90) % 360)} className="flex items-center justify-center gap-2 rounded-xl border border-line bg-white px-3 py-2.5 text-sm font-semibold hover:bg-mist">
                <RotateCw className="size-4" aria-hidden="true" /> Girar
              </button>
              <button type="button" onClick={() => setSquare((v) => !v)} aria-pressed={square}
                className={cn('flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold', square ? 'border-ink bg-ink text-white' : 'border-line bg-white hover:bg-mist')}>
                <Crop className="size-4" aria-hidden="true" /> Recortar
              </button>
            </div>
            {enhance && (
              <button type="button" className="flex w-full select-none items-center justify-center gap-2 rounded-lg py-2 text-sm text-gray-600 hover:bg-mist"
                onPointerDown={() => setPeek(true)} onPointerUp={() => setPeek(false)} onPointerLeave={() => setPeek(false)}>
                <Eye className="size-4" aria-hidden="true" /> Mantenga presionado para ver la original
              </button>
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}

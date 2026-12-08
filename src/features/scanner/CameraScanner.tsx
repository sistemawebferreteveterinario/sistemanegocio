import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, AlertTriangle, ScanLine, X, XCircle } from 'lucide-react'
import { cn } from '@/lib/cn'
import { toUserMessage } from '@/lib/errors'
import { isAndroid } from '@/desktop/platform'
import { CameraDenied, cameraKind, openCameraSettings, openWebCamera, webDetectorFor } from './camera'

export interface ScanFeedback { tone: 'ok' | 'warn' | 'error'; text: string }

/**
 * Pantalla de la cámara: guía para apuntar, resultado de la última lectura y
 * botón «Terminar». En modo continuo sigue leyendo un código tras otro.
 */
export function CameraScanner({ title, hint, continuous, onCode, onClose, extra }: {
  title: string
  hint: string
  continuous: boolean
  /** Qué hacer con el código; lo que devuelve se muestra en pantalla. */
  onCode: (code: string) => Promise<ScanFeedback | void> | ScanFeedback | void
  onClose: () => void
  /** Botón adicional debajo de «Terminar» (p. ej. opciones de conexión). */
  extra?: { label: string; onClick: () => void; testId?: string }
}) {
  const kind = cameraKind()
  const [last, setLast] = useState<ScanFeedback | null>(null)
  const [error, setError] = useState<{ text: string; settings: boolean } | null>(null)
  const [count, setCount] = useState(0)
  const video = useRef<HTMLVideoElement>(null)
  const alive = useRef(true)
  const onCodeRef = useRef(onCode)
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCodeRef.current = onCode; onCloseRef.current = onClose })

  const handle = async (code: string) => {
    try {
      const fb = await onCodeRef.current(code)
      if (fb) setLast(fb)
      setCount((c) => c + 1)
    } catch (e) {
      setLast({ tone: 'error', text: toUserMessage(e) })
    }
  }

  // Cámara del navegador.
  useEffect(() => {
    if (!kind) return
    alive.current = true
    let stream: MediaStream | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    const seen = new Map<string, number>()
    void (async () => {
      try {
        stream = await openWebCamera()
        const detector = await webDetectorFor()
        if (!alive.current) { stream.getTracks().forEach((t) => t.stop()); return }
        const v = video.current
        if (!v) return
        v.srcObject = stream
        await v.play().catch(() => {})
        const tick = async () => {
          if (!alive.current) return
          try {
            if (v.readyState >= 2) {
              const found = await detector.detect(v)
              const code = found[0]?.rawValue?.trim()
              const now = Date.now()
              // La misma etiqueta frente a la cámara no se cuenta dos veces seguidas.
              if (code && now - (seen.get(code) ?? 0) > 2500) {
                seen.set(code, now)
                await handle(code)
                if (!continuous) { onCloseRef.current(); return }
              }
            }
          } catch { /* cuadro no legible: se intenta con el siguiente */ }
          timer = setTimeout(() => void tick(), 220)
        }
        void tick()
      } catch (e) {
        if (alive.current) setError({ text: toUserMessage(e), settings: e instanceof CameraDenied })
      }
    })()
    return () => {
      alive.current = false
      if (timer) clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [kind, continuous])

  const Icon = last?.tone === 'ok' ? CheckCircle2 : last?.tone === 'warn' ? AlertTriangle : XCircle
  return createPortal(
    <div className="fixed inset-0 z-[60] flex flex-col text-white" style={{ visibility: 'visible' }} role="dialog" aria-modal="true" aria-label={title} data-testid="camera-scanner">
      {kind && <video ref={video} className="absolute inset-0 size-full bg-black object-cover" muted playsInline />}
      <div className="relative flex items-center gap-3 bg-ink/85 px-4 py-3">
        <ScanLine className="size-5 text-brand" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-semibold leading-tight">{title}</p>
          <p className="text-xs text-white/70">{hint}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Cerrar cámara" className="rounded-lg p-2 hover:bg-white/10"><X className="size-5" /></button>
      </div>
      <div className="relative flex flex-1 items-center justify-center">
        {error ? (
          <div className="mx-6 max-w-sm rounded-xl bg-white p-5 text-center text-ink shadow-xl">
            <XCircle className="mx-auto mb-2 size-8 text-red-600" aria-hidden="true" />
            <p className="text-sm">{error.text}</p>
            <div className="mt-4 flex justify-center gap-2">
              {error.settings && isAndroid() && <button type="button" className="rounded-lg bg-brand px-3 py-2 text-sm font-semibold" onClick={() => void openCameraSettings()}>Abrir ajustes</button>}
              <button type="button" className="rounded-lg border border-line px-3 py-2 text-sm font-semibold" onClick={onClose}>Cerrar</button>
            </div>
          </div>
        ) : (
          <div className="relative h-56 w-72 max-w-[80vw] rounded-2xl border-4 border-brand/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" aria-hidden="true">
            <div className="absolute inset-x-4 top-1/2 h-0.5 -translate-y-1/2 animate-pulse bg-red-500/80" />
          </div>
        )}
      </div>
      <div className="relative space-y-3 bg-ink/85 px-4 pb-6 pt-3">
        {last ? (
          <p className={cn('flex items-start gap-2 rounded-lg px-3 py-2 text-sm font-medium', last.tone === 'ok' ? 'bg-emerald-600' : last.tone === 'warn' ? 'bg-amber-500 text-ink' : 'bg-red-600')} data-testid="camera-last" aria-live="polite">
            <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> {last.text}
          </p>
        ) : (
          <p className="text-center text-sm text-white/80">Apunte la cámara al código. Se lee solo, sin tocar nada.</p>
        )}
        <button type="button" onClick={onClose} className="h-12 w-full rounded-xl bg-brand text-base font-bold text-ink">
          {continuous && count > 0 ? `Terminar (${count} leído${count === 1 ? '' : 's'})` : 'Terminar'}
        </button>
        {extra && (
          <button type="button" onClick={extra.onClick} data-testid={extra.testId} className="w-full py-1 text-center text-sm font-medium text-white/80 underline">
            {extra.label}
          </button>
        )}
      </div>
    </div>,
    document.body,
  )
}

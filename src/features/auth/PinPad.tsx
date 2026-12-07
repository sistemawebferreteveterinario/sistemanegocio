import { useEffect, useRef } from 'react'
import { Delete } from 'lucide-react'
import { cn } from '@/lib/cn'

interface PinPadProps {
  value: string
  onChange: (v: string) => void
  /** Se llama al completar los 4 números. */
  onComplete?: (v: string) => void
  disabled?: boolean
  /** Cambia de valor en cada error para repetir la animación. */
  errorKey?: number
  tone?: 'dark' | 'light'
  label?: string
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const

interface PadState { value: string; onChange: (v: string) => void; onComplete?: (v: string) => void; disabled?: boolean }

function pressKey(cur: PadState, k: string) {
  if (cur.disabled) return
  if (k === 'del') { cur.onChange(cur.value.slice(0, -1)); return }
  if (!/^\d$/.test(k) || cur.value.length >= 4) return
  const next = cur.value + k
  cur.value = next // dos teclas muy seguidas antes de volver a pintar
  cur.onChange(next)
  if (next.length === 4) cur.onComplete?.(next)
}

/** Teclado numérico de 4 dígitos (pantalla táctil, mouse o teclado físico). */
export function PinPad({ value, onChange, onComplete, disabled, errorKey = 0, tone = 'dark', label = 'Código de 4 números' }: PinPadProps) {
  const latest = useRef<PadState>({ value, onChange, onComplete, disabled })
  useEffect(() => { latest.current = { value, onChange, onComplete, disabled } })

  const press = (k: string) => pressKey(latest.current, k)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (/^\d$/.test(e.key)) { e.preventDefault(); pressKey(latest.current, e.key) }
      else if (e.key === 'Backspace') { e.preventDefault(); pressKey(latest.current, 'del') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const dark = tone === 'dark'
  return (
    <div className="select-none">
      <div key={errorKey} role="status" aria-label={`${label}: ${value.length} de 4`}
        className={cn('mb-6 flex justify-center gap-4', errorKey > 0 && 'animate-pin-shake')} data-testid="pin-dots">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={cn('size-4 rounded-full border-2 transition-colors',
            i < value.length ? 'border-brand bg-brand' : dark ? 'border-white/40' : 'border-gray-300')} />
        ))}
      </div>
      <div className="mx-auto grid max-w-[17rem] grid-cols-3 gap-3">
        {KEYS.map((k, i) => k === '' ? <span key={i} /> : (
          <button key={k} type="button" disabled={disabled} onClick={() => press(k)}
            aria-label={k === 'del' ? 'Borrar' : k}
            className={cn('grid h-16 place-items-center rounded-2xl text-2xl font-semibold transition active:scale-95 disabled:opacity-40',
              dark ? 'bg-white/10 text-white hover:bg-white/20' : 'bg-mist text-ink hover:bg-gray-200',
              k === 'del' && (dark ? 'bg-transparent text-white/70' : 'bg-transparent text-gray-500'))}>
            {k === 'del' ? <Delete className="size-6" /> : k}
          </button>
        ))}
      </div>
    </div>
  )
}

import { useState, type ReactNode } from 'react'
import { Download, Printer } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { TextField } from '@/components/ui/Field'
import { formatDate, formatMoney } from '@/lib/format'
import { cn } from '@/lib/cn'
import { RANGE_LABEL, rangeError, rangeFor, type RangeKey } from './range'

export interface DateRange { key: RangeKey; from: string; to: string }

/** Selector de periodo: botones rápidos + fechas personalizadas. */
export function RangeFilter({ value, today, onChange }: { value: DateRange; today: string; onChange: (r: DateRange) => void }) {
  const [from, setFrom] = useState(value.from)
  const [to, setTo] = useState(value.to)
  const err = value.key === 'custom' ? rangeError(from, to) : null
  const keys: RangeKey[] = ['today', 'yesterday', 'week', 'month', 'last_month', 'custom']
  return (
    <div className="space-y-3 print:hidden">
      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Periodo">
        {keys.map((k) => (
          <button key={k} type="button" aria-pressed={value.key === k}
            onClick={() => {
              if (k === 'custom') { onChange({ key: 'custom', from: value.from, to: value.to }); setFrom(value.from); setTo(value.to) }
              else onChange({ key: k, ...rangeFor(k, today) })
            }}
            className={cn('shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium',
              value.key === k ? 'border-ink bg-ink text-white' : 'border-line bg-white text-graphite hover:border-gray-400')}>
            {RANGE_LABEL[k]}
          </button>
        ))}
      </div>
      {value.key === 'custom' && (
        <div className="flex flex-wrap items-end gap-3">
          <TextField label="Desde" type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} />
          <TextField label="Hasta" type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} />
          <Button variant="secondary" disabled={!!err} onClick={() => onChange({ key: 'custom', from, to })}>Ver</Button>
          {err && <p className="w-full text-sm text-red-600">{err}</p>}
        </div>
      )}
    </div>
  )
}

export function periodLabel(r: DateRange, tz: string) {
  return r.from === r.to ? formatDate(r.from, tz) : `${formatDate(r.from, tz)} al ${formatDate(r.to, tz)}`
}

/** Botones de exportar e imprimir. */
export function ReportActions({ onExport }: { onExport?: () => void }) {
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      {onExport && <Button variant="secondary" size="sm" icon={<Download className="size-4" />} onClick={onExport}>Exportar a Excel</Button>}
      <Button variant="secondary" size="sm" icon={<Printer className="size-4" />} onClick={() => window.print()}>Imprimir</Button>
    </div>
  )
}

/** Cifra destacada con explicación corta. */
export function Metric({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'dark' | 'warn' | 'bad' }) {
  return (
    <div className={cn('min-w-0 rounded-[var(--radius-card)] border p-4', tone === 'dark' ? 'border-ink bg-ink text-white' : 'border-line bg-white')}>
      <p className={cn('text-xs font-medium', tone === 'dark' ? 'text-white/70' : 'text-gray-500')}>{label}</p>
      <p className={cn('mt-1 truncate text-xl font-bold tabular sm:text-2xl', tone === 'warn' && 'text-amber-700', tone === 'bad' && 'text-red-600')}>{value}</p>
      {hint && <p className={cn('mt-0.5 text-xs', tone === 'dark' ? 'text-white/60' : 'text-gray-500')}>{hint}</p>}
    </div>
  )
}

/** Barra horizontal de proporción con etiqueta y monto (para medios de pago, categorías…). */
export function ShareRow({ label, amount, max, currency, extra }: { label: string; amount: number; max: number; currency: string; extra?: ReactNode }) {
  const pct = max > 0 ? Math.max((amount / max) * 100, amount > 0 ? 1.5 : 0) : 0
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 truncate">{label}</span>
        <span className="shrink-0 font-semibold tabular">{formatMoney(amount, currency)}{extra}</span>
      </div>
      <div className="h-2 rounded-full bg-mist" aria-hidden="true">
        <div className="h-2 rounded-full bg-ink" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

/**
 * Ventas por día: una sola serie (barras finas, sin leyenda; el título la nombra).
 * Al pasar el cursor o tocar una barra se muestra fecha, monto y n.º de ventas.
 */
export function DailyBars({ days, currency, timeZone }: { days: Array<{ day: string; total: number; count: number }>; currency: string; timeZone: string }) {
  const [hover, setHover] = useState<number | null>(null)
  if (days.length < 2) return null
  const max = Math.max(...days.map((d) => d.total), 1)
  const peak = days.reduce((a, d, i) => (d.total > days[a]!.total ? i : a), 0)
  const h = hover !== null ? days[hover] : null
  return (
    <figure className="space-y-2">
      <figcaption className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-semibold">Ventas por día</span>
        <span className="text-xs text-gray-500">Máximo {formatMoney(max, currency)}</span>
      </figcaption>
      <div className="relative">
        <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-line" aria-hidden="true" />
        <div className="flex h-40 items-end gap-[2px] border-b border-gray-300" role="img"
          aria-label={`Ventas por día. Día más alto: ${formatDate(days[peak]!.day, timeZone)} con ${formatMoney(days[peak]!.total, currency)}. El detalle está en la tabla.`}
          onMouseLeave={() => setHover(null)}>
          {days.map((d, i) => (
            <button key={d.day} type="button" tabIndex={-1} aria-hidden="true"
              className="group flex h-full min-w-0 flex-1 items-end"
              onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onClick={() => setHover(i)}>
              <span className={cn('block w-full rounded-t-[4px] transition-colors', hover === i ? 'bg-brand' : 'bg-ink')}
                style={{ height: `${(d.total / max) * 100}%`, minHeight: d.total > 0 ? 2 : 0 }} />
            </button>
          ))}
        </div>
        {h && hover !== null && (
          <div className="pointer-events-none absolute -top-2 z-10 -translate-y-full rounded-lg bg-ink px-3 py-2 text-xs text-white shadow-lg"
            style={{ left: `clamp(0px, calc(${((hover + 0.5) / days.length) * 100}% - 70px), calc(100% - 140px))` }}>
            <p className="font-medium">{formatDate(h.day, timeZone)}</p>
            <p className="tabular">{formatMoney(h.total, currency)} · {h.count} {h.count === 1 ? 'venta' : 'ventas'}</p>
          </div>
        )}
      </div>
      <div className="flex justify-between text-xs text-gray-500">
        <span>{formatDate(days[0]!.day, timeZone)}</span>
        <span>{formatDate(days[days.length - 1]!.day, timeZone)}</span>
      </div>
    </figure>
  )
}

/** Título de sección dentro de un reporte. */
export function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-base font-semibold">{children}</h2>
      {aside}
    </div>
  )
}

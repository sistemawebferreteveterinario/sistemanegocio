import { useState } from 'react'
import { Droplets, Ruler, Weight, type LucideIcon } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/cn'
import { parseDecimal } from '@/lib/numbers'
import { GROUPS, VARA_M, convert, findGroup, formatAmount, unitName, type UnitGroup } from './units'

const ICONS: Record<UnitGroup, LucideIcon> = { length: Ruler, weight: Weight, volume: Droplets }
const STORAGE_KEY = 'convertidor-medidas'

interface Saved { group: UnitGroup; from: Partial<Record<UnitGroup, string>> }

function loadSaved(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Saved | null
    if (s && GROUPS.some((g) => g.id === s.group)) return { group: s.group, from: s.from ?? {} }
  } catch { /* sin datos guardados */ }
  return { group: 'length', from: {} }
}

/**
 * Convertir medidas al vender: escriba la cantidad, toque la medida en que está
 * y vea al instante cuánto es en todas las demás (yardas, metros, varas, libras…).
 * Funciona sin internet.
 */
export function UnitConverterDialog({ onClose }: { onClose: () => void }) {
  const [saved, setSaved] = useState(loadSaved)
  const [text, setText] = useState('1')
  const group = findGroup(saved.group)
  const from = group.units.find((u) => u.id === saved.from[group.id]) ?? group.units[0]!
  const value = parseDecimal(text)
  const valid = value !== null && !Number.isNaN(value) && value >= 0

  const update = (next: Saved) => {
    setSaved(next)
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch { /* almacenamiento lleno o bloqueado */ }
  }

  return (
    <Dialog open onClose={onClose} size="lg" title="Convertir medidas" description="Escriba la cantidad y toque la medida en que está."
      footer={<Button onClick={onClose}>Listo</Button>}>
      <div className="space-y-4" data-testid="unit-converter">
        <div className="grid grid-cols-3 gap-2" role="tablist" aria-label="Tipo de medida">
          {GROUPS.map((g) => {
            const Icon = ICONS[g.id]
            const on = g.id === group.id
            return (
              <button key={g.id} type="button" role="tab" aria-selected={on} data-testid={`conv-group-${g.id}`}
                onClick={() => update({ ...saved, group: g.id })}
                className={cn('flex flex-col items-center gap-1 rounded-xl border px-2 py-2.5 text-center', on ? 'border-ink bg-ink text-white' : 'border-line bg-white hover:bg-mist')}>
                <Icon className="size-5" aria-hidden="true" />
                <span className="text-sm font-semibold">{g.label}</span>
                <span className={cn('hidden text-xs sm:block', on ? 'text-white/75' : 'text-gray-500')}>{g.hint}</span>
              </button>
            )
          })}
        </div>

        <div>
          <label htmlFor="conv-qty" className="mb-1 block text-sm font-medium">1. Cantidad</label>
          <input id="conv-qty" data-testid="conv-qty" inputMode="decimal" autoComplete="off" autoFocus value={text}
            onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()}
            className={cn('h-14 w-full rounded-xl border bg-white px-4 text-2xl font-semibold tabular shadow-sm focus:outline-none focus:ring-2 focus:ring-brand/60',
              valid || text.trim() === '' ? 'border-line focus:border-ink' : 'border-red-400')} />
          {!valid && text.trim() !== '' && <p className="mt-1 text-sm text-red-700">Escriba solo números, por ejemplo 10 o 2.5</p>}
        </div>

        <div>
          <p className="mb-1 text-sm font-medium">2. ¿En qué medida está?</p>
          <div className="flex flex-wrap gap-2">
            {group.units.map((u) => {
              const on = u.id === from.id
              return (
                <button key={u.id} type="button" aria-pressed={on} data-testid={`conv-from-${u.id}`}
                  onClick={() => update({ ...saved, from: { ...saved.from, [group.id]: u.id } })}
                  className={cn('rounded-full border px-3.5 py-2 text-sm font-semibold', on ? 'border-brand bg-brand text-ink' : 'border-line bg-white hover:bg-mist')}>
                  {u.many[0]!.toUpperCase() + u.many.slice(1)}
                </button>
              )
            })}
          </div>
        </div>

        <section aria-live="polite" data-testid="conv-results" className="rounded-xl border border-line bg-mist/50 p-3">
          {valid ? (
            <>
              <p className="mb-2 text-sm text-gray-600"><span className="font-semibold text-ink">{formatAmount(value)} {unitName(from, value)}</span> {Math.abs(value) === 1 ? 'equivale' : 'equivalen'} a:</p>
              <ul className="grid gap-2 sm:grid-cols-2">
                {group.units.filter((u) => u.id !== from.id).map((u, i) => {
                  const r = convert(value, from, u)
                  return (
                    <li key={u.id} data-testid={`conv-to-${u.id}`}
                      className={cn('flex items-baseline justify-between gap-3 rounded-lg bg-white px-3 py-2 shadow-sm', i < 2 && 'ring-1 ring-brand')}>
                      <span className="text-sm text-gray-600">{u.many[0]!.toUpperCase() + u.many.slice(1)}</span>
                      <span className="text-lg font-bold tabular">{formatAmount(r)} <span className="text-sm font-medium text-gray-500">{u.symbol}</span></span>
                    </li>
                  )
                })}
              </ul>
            </>
          ) : <p className="text-sm text-gray-600">Escriba una cantidad para ver el resultado.</p>}
        </section>

        <p className="text-xs text-gray-500">
          {group.id === 'length' && <>1 yarda = 0.9144 m · 1 vara = {VARA_M} m (vara castellana) · 1 pulgada = 2.54 cm. </>}
          {group.id === 'weight' && <>1 libra = 16 onzas = 453.6 g · 1 arroba = 25 libras · 1 quintal = 100 libras. </>}
          {group.id === 'volume' && <>1 galón (EE. UU.) = 3.785 litros = 128 onzas líquidas · 1 ml = 1 cc. </>}
          Funciona sin internet.
        </p>
      </div>
    </Dialog>
  )
}

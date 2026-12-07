import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/cn'

interface StatCardProps {
  label: string
  value: ReactNode
  icon: LucideIcon
  hint?: ReactNode
  tone?: 'default' | 'brand' | 'warning'
  loading?: boolean
}

export function StatCard({ label, value, icon: Icon, hint, tone = 'default', loading }: StatCardProps) {
  return (
    <div
      className={cn(
        'relative overflow-hidden rounded-[var(--radius-card)] border p-4 shadow-[var(--shadow-card)]',
        tone === 'brand' ? 'border-ink bg-ink text-white' : 'border-line bg-white',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <p className={cn('text-[11px] font-semibold uppercase tracking-wide sm:text-xs', tone === 'brand' ? 'text-white/70' : 'text-gray-500')}>{label}</p>
        <span
          className={cn(
            'rounded-lg p-1.5',
            tone === 'brand' ? 'bg-brand text-ink' : tone === 'warning' ? 'bg-amber-100 text-amber-700' : 'bg-brand-soft text-brand-ink',
          )}
        >
          <Icon className="size-4" aria-hidden="true" />
        </span>
      </div>
      <div className="mt-3 break-words text-base font-bold leading-tight tabular min-[380px]:text-lg sm:text-2xl">
        {loading ? <span className="inline-block h-7 w-28 animate-pulse rounded bg-current opacity-10" /> : value}
      </div>
      {hint && <p className={cn('mt-1 text-xs', tone === 'brand' ? 'text-white/60' : 'text-gray-500')}>{hint}</p>}
    </div>
  )
}

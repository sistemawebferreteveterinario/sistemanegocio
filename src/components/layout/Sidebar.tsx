import { APP_VERSION, appKindLabel, isDesktop } from '@/desktop/platform'
import { NavLink } from 'react-router-dom'
import { Lock } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { fetchOfflineReviewCount } from '@/features/offlineReview/offlineReview.service'
import { cn } from '@/lib/cn'
import { useAuth } from '@/features/auth/useAuth'
import { BrandMark } from './BrandMark'
import { CURRENT_PHASE, NAVIGATION, isAvailable } from './navigation'

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { can, store } = useAuth()

  return (
    <div className="flex h-full flex-col bg-ink text-white">
      <div className="px-5 py-5">
        <BrandMark subtitle={store?.store_name} />
      </div>
      <nav aria-label="Menú principal" className="flex-1 overflow-y-auto px-3 pb-6">
        {NAVIGATION.map((section) => {
          const items = section.items.filter((i) => !i.need || can(i.need))
          if (items.length === 0) return null
          return (
            <div key={section.title} className="mt-4 first:mt-0">
              <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-white/35">{section.title}</p>
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const Icon = item.icon
                  if (!isAvailable(item)) {
                    return (
                      <li key={item.to}>
                        <span
                          className="flex cursor-not-allowed items-center gap-3 rounded-lg px-3 py-2 text-sm text-white/35"
                          title={`Disponible en la Fase ${item.availableInPhase}`}
                          aria-disabled="true"
                        >
                          <Icon className="size-4 shrink-0" aria-hidden="true" />
                          <span className="flex-1 truncate">{item.label}</span>
                          <span className="inline-flex items-center gap-1 rounded bg-white/5 px-1.5 py-0.5 text-[10px] font-medium">
                            <Lock className="size-3" aria-hidden="true" /> F{item.availableInPhase}
                          </span>
                        </span>
                      </li>
                    )
                  }
                  return (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        end={item.to === '/'}
                        onClick={onNavigate}
                        className={({ isActive }) =>
                          cn(
                            'group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                            isActive ? 'bg-brand text-ink' : 'text-white/75 hover:bg-white/8 hover:text-white',
                          )
                        }
                      >
                        {({ isActive }) => (
                          <>
                            <Icon className="size-4 shrink-0" aria-hidden="true" />
                            <span className="flex-1 truncate">{item.label}</span>
                            {item.badge === 'offlineReview' && store && <ReviewCount storeId={store.store_id} active={isActive} />}
                          </>
                        )}
                      </NavLink>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}
      </nav>
      <div className="border-t border-white/10 px-5 py-3 text-[11px] text-white/35">TechWorld Studio · {isDesktop() ? `${appKindLabel()} v${APP_VERSION}` : `v0.${CURRENT_PHASE} (Fase ${CURRENT_PHASE})`}</div>
    </div>
  )
}

/** Cuántas operaciones hechas sin internet esperan revisión. */
function ReviewCount({ storeId, active }: { storeId: string; active: boolean }) {
  const q = useQuery({
    queryKey: ['offline-review-count', storeId],
    queryFn: () => fetchOfflineReviewCount(storeId),
    refetchInterval: 120_000,
    retry: false,
  })
  if (!q.data) return null
  return (
    <span className={cn('rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none tabular', active ? 'bg-ink text-brand' : 'bg-brand text-ink')} data-testid="review-count"
      aria-label={`${q.data} por revisar`}>
      {q.data > 99 ? '99+' : q.data}
    </span>
  )
}

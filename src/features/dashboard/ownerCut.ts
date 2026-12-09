import { useQuery } from '@tanstack/react-query'
import { fetchOwnerCutPercent } from '@/features/settings/settings.service'
import type { StoreContext } from '@/types/domain'

/** Parte del dueño de una ganancia (solo si hubo ganancia). */
export function ownerCut(profit: number | null | undefined, pct: number): number {
  if (!(pct > 0) || profit == null || !(profit > 0)) return 0
  return Math.round(profit * pct) / 100
}

/** Suma de la parte del dueño día por día (un día con pérdida no aparta nada). */
export function ownerCutByDays(days: Array<{ profit: number | null | undefined }>, pct: number): number {
  return Math.round(days.reduce((a, d) => a + ownerCut(d.profit, pct) * 100, 0)) / 100
}

export const formatPct = (pct: number) => `${pct.toLocaleString('es-NI', { maximumFractionDigits: 2 })} %`

/** % del dueño: solo para el administrador y cuando puede ver las ganancias (0 = no se muestra). */
export function useOwnerCutPercent(store: Pick<StoreContext, 'store_id' | 'role_code' | 'is_owner'>, financials: boolean): { pct: number; loading: boolean } {
  const isAdmin = store.role_code === 'admin' || store.is_owner
  const q = useQuery({ queryKey: ['owner-cut', store.store_id], queryFn: () => fetchOwnerCutPercent(store.store_id), enabled: financials && isAdmin, staleTime: 5 * 60_000 })
  return { pct: financials && isAdmin ? (q.data ?? 0) : 0, loading: q.isLoading && financials && isAdmin }
}

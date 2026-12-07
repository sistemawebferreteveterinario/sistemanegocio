import { useAuth, useStore } from '@/features/auth/useAuth'
import type { DocContext } from './builders'

/** Datos comunes de los reportes exportados: negocio, moneda, zona horaria y quién lo genera. */
export function useDocContext(period: string | null, stamp: string): DocContext {
  const store = useStore()
  const { context } = useAuth()
  const p = context?.profile
  return {
    store: store.store_name,
    currency: store.currency_symbol,
    timeZone: store.timezone,
    generatedBy: p?.full_name?.trim() || 'Usuario del sistema',
    period,
    stamp,
  }
}

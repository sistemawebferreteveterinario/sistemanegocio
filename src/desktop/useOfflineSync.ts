import { useEffect } from 'react'
import { useAuth } from '@/features/auth/useAuth'
import { isDesktop } from './platform'
import { startOfflineSync } from './offlineData'

/** En el programa de escritorio, mantiene al día la copia local de la tienda abierta. */
export function useOfflineSync() {
  const { store, session } = useAuth()
  const storeId = session ? store?.store_id ?? null : null
  useEffect(() => {
    if (!isDesktop() || !storeId) return
    return startOfflineSync(storeId)
  }, [storeId])
}

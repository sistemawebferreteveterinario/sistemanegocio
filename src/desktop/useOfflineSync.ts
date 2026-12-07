import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/features/auth/useAuth'
import { isDesktop } from './platform'
import { onConnectionChange } from './connection'
import { refreshSnapshot, startOfflineSync } from './offlineData'
import { refreshQueueState, syncPending } from './offlineQueue'

/** Consultas que cambian de fuente (nube ↔ computadora) con la conexión: punto de venta, caja y clientes. */
const POS_KEYS = new Set(['pos-products', 'pos-customers', 'sales-settings', 'my-cash-session', 'banks', 'sales', 'dashboard', 'products',
  'cash-registers', 'cash-sessions', 'cash-session', 'customers', 'customer', 'customer-detail', 'portfolio', 'payments', 'payment'])
const SYNC_EVERY_MS = 60_000

/**
 * En el programa de escritorio:
 *  * mantiene al día la copia local de la tienda abierta,
 *  * envía lo hecho sin internet (ventas, caja, abonos) en cuanto hay conexión (y cada minuto),
 *  * al cambiar la conexión, vuelve a pedir los datos del punto de venta a la fuente correcta.
 */
export function useOfflineSync() {
  const { store, session } = useAuth()
  const qc = useQueryClient()
  const storeId = session ? store?.store_id ?? null : null
  useEffect(() => {
    if (!isDesktop() || !storeId) return
    const stopSnapshot = startOfflineSync(storeId)
    const refetch = () => void qc.invalidateQueries({ predicate: (q) => POS_KEYS.has(String(q.queryKey[0])) })
    const send = async () => {
      const sent = await syncPending(storeId)
      if (sent > 0) {
        await refreshSnapshot(storeId)
        refetch()
      }
    }
    void refreshQueueState(storeId).then(send)
    const timer = window.setInterval(() => void send(), SYNC_EVERY_MS)
    const off = onConnectionChange((c) => {
      refetch()
      if (c === 'online') void send()
    })
    return () => { stopSnapshot(); window.clearInterval(timer); off() }
  }, [storeId, qc])
}

import { CloudOff } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { useConnection } from './connection'
import { isDesktop } from './platform'
import { getSnapshot, useOfflineData } from './offlineData'
import { useQueueState } from './offlineQueue'

/** Aviso en el punto de venta cuando se vende sin internet. */
export function OfflinePosBanner({ storeId }: { storeId: string }) {
  const conn = useConnection()
  useOfflineData() // vuelve a dibujar al terminar una descarga
  const q = useQueueState()
  if (!isDesktop()) return null
  const snap = getSnapshot(storeId)
  if (conn !== 'offline') {
    return q.pending > 0
      ? <Alert tone="info">{q.syncing ? 'Enviando' : 'Por enviar'} {q.pending} venta(s) hechas sin internet…</Alert>
      : null
  }
  if (!snap) {
    return <Alert tone="error" title="Sin internet">Esta computadora no tiene datos descargados: no se puede vender hasta que vuelva el internet.</Alert>
  }
  if (!snap.device.invoice_series) {
    return <Alert tone="error" title="Sin internet">Este equipo no tiene serie de factura asignada; sin internet no puede vender. Un administrador debe asignarla en Usuarios → Equipos autorizados.</Alert>
  }
  return (
    <div role="status" data-testid="pos-offline" className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      <CloudOff className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <div>
        <p className="font-semibold">Vendiendo sin internet · serie {snap.device.invoice_series}</p>
        <p>Las ventas se guardan en esta computadora y se envían solas cuando vuelva la conexión.{q.pending > 0 ? ` Por enviar: ${q.pending}.` : ''} Sin internet no se pueden registrar clientes nuevos ni abrir o cerrar caja.</p>
      </div>
    </div>
  )
}

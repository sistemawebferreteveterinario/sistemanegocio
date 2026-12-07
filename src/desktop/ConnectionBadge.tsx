import { CloudOff, MonitorCheck } from 'lucide-react'
import { useConnection } from './connection'
import { isDesktop } from './platform'

/**
 * Aviso de conexión en la barra superior.
 * Sin internet: aviso claro. En el programa de escritorio con internet: «Escritorio · en línea».
 */
export function ConnectionBadge() {
  const state = useConnection()
  if (state === 'offline') {
    return (
      <span role="status" data-testid="connection-offline"
        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-amber-100 px-3 text-sm font-semibold text-amber-900 ring-1 ring-amber-300">
        <CloudOff className="size-4" aria-hidden="true" /> Sin internet
      </span>
    )
  }
  if (!isDesktop()) return null
  return (
    <span title="Programa de escritorio conectado a la nube"
      className="hidden h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-emerald-700 md:inline-flex">
      <MonitorCheck className="size-4" aria-hidden="true" /> En línea
    </span>
  )
}

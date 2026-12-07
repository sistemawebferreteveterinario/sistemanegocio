import { Link } from 'react-router-dom'
import { CloudOff, MonitorCheck } from 'lucide-react'
import { useConnection } from './connection'
import { isDesktop } from './platform'
import { useOfflineData } from './offlineData'
import { useQueueState } from './offlineQueue'

/**
 * Aviso de conexión en la barra superior.
 * Sin internet: aviso claro. En el programa de escritorio lleva a «Datos sin internet».
 */
export function ConnectionBadge() {
  const state = useConnection()
  const { status } = useOfflineData()
  const q = useQueueState()
  const pending = q.pending > 0 ? ` · ${q.pending} por enviar` : ''
  const desktop = isDesktop()
  if (state === 'offline') {
    const cls = 'inline-flex h-9 items-center gap-1.5 rounded-lg bg-amber-100 px-3 text-sm font-semibold text-amber-900 ring-1 ring-amber-300'
    const body = <><CloudOff className="size-4" aria-hidden="true" /> Sin internet{desktop ? pending : ''}</>
    return desktop
      ? <Link to="/equipo" role="status" data-testid="connection-offline" className={cls}>{body}</Link>
      : <span role="status" data-testid="connection-offline" className={cls}>{body}</span>
  }
  if (!desktop) return null
  return (
    <Link to="/equipo" title="Programa de escritorio conectado a la nube. Ver datos guardados en esta computadora."
      className="hidden h-9 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-emerald-700 hover:bg-mist md:inline-flex">
      <MonitorCheck className="size-4" aria-hidden="true" /> {q.syncing ? 'Enviando ventas…' : status === 'downloading' ? 'Descargando…' : `En línea${pending}`}
    </Link>
  )
}

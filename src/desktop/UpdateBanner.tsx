import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { toUserMessage } from '@/lib/errors'
import { isDesktop, isMainWindow } from './platform'
import { checkForUpdate } from './updates'

/** Aviso de versión nueva (programa de Windows y app de Android). */
export function UpdateBanner() {
  const enabled = isDesktop() && isMainWindow()
  const q = useQuery({ queryKey: ['app-update'], queryFn: checkForUpdate, enabled, retry: false, staleTime: 60 * 60_000, refetchInterval: 6 * 60 * 60_000 })
  const [hidden, setHidden] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [pct, setPct] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const u = q.data
  if (!enabled || !u || hidden === u.version) return null

  const run = async () => {
    setError(null); setBusy(true)
    try {
      if (u.kind === 'windows') await u.install(setPct)
      else { await u.open(); setBusy(false) }
    } catch (e) { setError(toUserMessage(e)); setBusy(false) }
  }

  return (
    <div role="status" className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-brand px-4 py-2.5 text-sm text-ink sm:px-6 lg:px-8 print:hidden" data-testid="update-banner">
      <Download className="size-5 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1">
        <strong>Hay una versión nueva ({u.version}).</strong>{' '}
        {u.kind === 'windows'
          ? busy ? `Descargando${pct !== null ? ` ${pct} %` : '…'} El programa se reiniciará solo; lo guardado no se pierde.` : 'Se instala en un momento y el programa se reinicia. Lo guardado no se pierde.'
          : 'Toque «Descargar» y luego «Instalar». Se instala encima: no se pierden los datos.'}
        {error && <span className="block font-medium text-red-800">No se pudo actualizar: {error}</span>}
      </p>
      <Button size="sm" variant="dark" onClick={() => void run()} loading={busy} data-testid="update-now">
        {u.kind === 'windows' ? 'Actualizar ahora' : 'Descargar'}
      </Button>
      {!busy && <button type="button" className="rounded p-1 hover:bg-black/10" aria-label="Más tarde" onClick={() => setHidden(u.version)}><X className="size-4" /></button>}
    </div>
  )
}

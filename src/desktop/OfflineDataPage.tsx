import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CloudDownload, Contact, Hash, MonitorCog, Package, RefreshCw, UsersRound, Wallet } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { StatCard } from '@/components/ui/StatCard'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { formatDateTime } from '@/lib/format'
import { isAndroid, isDesktop } from './platform'
import { useConnection } from './connection'
import { isStale, refreshSnapshot, useOfflineData } from './offlineData'
import { OfflineOpsList } from './OfflineOpsList'
import { PrinterSettingsCard } from './PrinterSettingsCard'
import { formatInvoice, localLastNumber, useQueueState } from './offlineQueue'

/** «Datos sin internet»: qué tiene guardado esta computadora y cuándo se descargó. */
export function OfflineDataPage() {
  const store = useStore()
  const { can } = useAuth()
  const conn = useConnection()
  const { status, summary, error } = useOfflineData()
  const queue = useQueueState()
  const series = summary?.series ?? null
  // Lo emitido aquí cuenta aunque la nube aún no lo tenga (igual que al vender).
  const local = useQuery({
    queryKey: ['offline-local-number', series, queue.pending, queue.lastSync],
    queryFn: () => (series ? localLastNumber(series) : Promise.resolve(0)),
    enabled: isDesktop() && !!series,
  })

  if (!isDesktop()) {
    return (
      <>
        <PageHeader title="Datos sin internet" />
        <Alert tone="info">Esta función es del programa de escritorio para Windows. En el navegador se necesita internet.</Alert>
      </>
    )
  }

  const busy = status === 'downloading'
  const stale = summary ? isStale(summary.downloadedAt) : true
  const next = summary && series ? formatInvoice(series, Math.max(summary.lastNumber, local.data ?? 0) + 1) : null

  return (
    <>
      <PageHeader title="Datos sin internet" description="Copia de la tienda guardada en esta computadora para seguir trabajando si se va el internet."
        actions={status !== 'no-device' && (
          <Button onClick={() => void refreshSnapshot(store.store_id)} loading={busy} disabled={conn === 'offline'} data-testid="offline-refresh">
            <RefreshCw className="size-4" /> Actualizar ahora
          </Button>
        )} />

      {status === 'no-device' && (
        <Alert tone="warning" className="mb-4">
          {error ?? 'Esta computadora no está autorizada. Un administrador debe entrar con su correo y contraseña en este equipo y activarlo.'}
        </Alert>
      )}
      {status === 'error' && error && <Alert tone="error" className="mb-4">No se pudo descargar: {error}</Alert>}
      {conn === 'offline' && <Alert tone="warning" className="mb-4">Sin internet. Se muestran los últimos datos descargados.</Alert>}

      {summary ? (
        <>
          <p className="mb-4 flex items-center gap-2 text-sm text-graphite" data-testid="offline-downloaded">
            <CloudDownload className="size-4" aria-hidden="true" />
            Última descarga: <strong>{formatDateTime(summary.downloadedAt, store.timezone)}</strong>
            {stale && <span className="inline-flex items-center gap-1 text-amber-700"><AlertTriangle className="size-4" /> hace más de un día</span>}
          </p>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Productos" value={summary.products} icon={Package} />
            <StatCard label="Clientes" value={summary.customers} icon={Contact} />
            <StatCard label="Cuentas por cobrar" value={summary.receivables} icon={Wallet} />
            <StatCard label="Usuarios" value={summary.members} icon={UsersRound} />
          </div>
          <Card className="mt-6">
            <CardHeader title="Este equipo" />
            <dl className="grid gap-4 px-5 pb-5 text-sm sm:grid-cols-3">
              <div><dt className="text-gray-500">Caja asignada</dt><dd className="font-medium">{summary.registerName ?? 'Sin asignar'}</dd></div>
              <div><dt className="text-gray-500">Serie de factura</dt><dd className="font-medium" data-testid="offline-series">{summary.series ?? 'Sin asignar'}</dd></div>
              <div><dt className="text-gray-500">Próxima factura sin internet</dt><dd className="flex items-center gap-1 font-medium"><Hash className="size-4" />{summary.series ? next : '—'}</dd></div>
            </dl>
            {(!summary.series || !summary.registerName) && (
              <div className="px-5 pb-5">
                <Alert tone="info">
                  Para vender sin internet, este equipo necesita su caja y su serie (por ejemplo F1, F2, F3).
                  {can('users.manage') ? <> Asígnelas en <Link className="font-semibold underline" to="/usuarios">Usuarios → Equipos autorizados</Link>.</> : ' Pídaselo a un administrador.'}
                </Alert>
              </div>
            )}
          </Card>
        </>
      ) : status !== 'no-device' && (
        <Card className="p-6 text-sm text-gray-600">
          <MonitorCog className="mb-2 size-6 text-graphite" />
          {busy ? 'Descargando los datos de la tienda…' : 'Aún no hay datos guardados en esta computadora. Se descargan automáticamente al tener internet.'}
        </Card>
      )}

      {!isAndroid() && <PrinterSettingsCard />}

      {status !== 'no-device' && <OfflineOpsList storeId={store.store_id} timeZone={store.timezone} currency={store.currency_symbol} />}

      <p className="mt-6 text-xs text-gray-500">
        Se actualiza solo al entrar, cada 5 minutos y al volver el internet. No guarda costos, contraseñas ni códigos.
        Sin internet se puede vender, abrir y cerrar caja, registrar ingresos y egresos y cobrar abonos (con la serie del equipo). Registrar clientes nuevos y entrar al programa todavía necesitan internet.
      </p>
    </>
  )
}

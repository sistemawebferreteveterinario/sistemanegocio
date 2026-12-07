import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Printer, Send } from 'lucide-react'
import { Card, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { openTicket } from '@/features/pos/shared'
import { formatDateTime, formatMoney } from '@/lib/format'
import { useConnection } from './connection'
import { refreshSnapshot } from './offlineData'
import { listQueue, syncPending, useQueueState, type OpStatus } from './offlineQueue'
import { issueText } from './issues'

const LABEL: Record<OpStatus, { text: string; tone: 'warning' | 'success' | 'brand' | 'danger' }> = {
  pendiente: { text: 'Por enviar', tone: 'warning' },
  aplicada: { text: 'Enviada', tone: 'success' },
  revision: { text: 'Enviada · revisar', tone: 'brand' },
  rechazada: { text: 'No aceptada', tone: 'danger' },
}

/** Ventas hechas sin internet en esta computadora y su estado de envío. */
export function OfflineSalesList({ storeId, timeZone, currency }: { storeId: string; timeZone: string; currency: string }) {
  const conn = useConnection()
  const q = useQueueState()
  const qc = useQueryClient()
  // Se vuelve a leer cada vez que cambia la cola (envío, venta nueva).
  const ops = useQuery({ queryKey: ['offline-queue', storeId, q.pending, q.review, q.rejected, q.lastSync], queryFn: () => listQueue(storeId) })
  const list = (ops.data ?? []).slice().reverse().slice(0, 100)

  const sendNow = async () => {
    const n = await syncPending(storeId)
    if (n > 0) { await refreshSnapshot(storeId); void qc.invalidateQueries() }
  }

  return (
    <Card className="mt-6">
      <CardHeader title="Ventas hechas sin internet"
        description="Se envían solas a la nube cuando hay conexión. Lo que no cuadre (precio, existencia, crédito) se marca para que el administrador lo revise."
        actions={q.pending > 0 && (
          <Button size="sm" icon={<Send className="size-4" />} loading={q.syncing} disabled={conn === 'offline'} onClick={() => void sendNow()} data-testid="offline-send">
            Enviar ahora ({q.pending})
          </Button>
        )} />
      {q.lastError && q.pending > 0 && <div className="px-5 pb-3"><Alert tone="warning">No se pudo enviar: {q.lastError}. Se reintentará solo.</Alert></div>}
      {list.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-gray-500">No hay ventas hechas sin internet en esta computadora.</p>
      ) : (
        <ul className="divide-y divide-line" data-testid="offline-sales">
          {list.map((o) => {
            const issues = o.result?.issues ?? []
            const finalInvoice = o.result?.invoice_code && o.result.invoice_code !== o.invoice ? o.result.invoice_code : null
            return (
              <li key={o.id} className="flex flex-wrap items-start gap-3 px-5 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {o.invoice}{finalInvoice && <span className="text-sm text-gray-500"> → {finalInvoice}</span>}
                    <span className="ml-2 font-normal text-gray-500">{formatMoney(o.receipt.total, currency)}</span>
                  </p>
                  <p className="text-xs text-gray-500">{formatDateTime(o.createdAt, timeZone)} · {o.receipt.seller_name}{o.receipt.customer_name ? ` · ${o.receipt.customer_name}` : ''}</p>
                  {issues.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs text-graphite">{issues.map((i, k) => <li key={k}>{issueText(i, currency)}</li>)}</ul>}
                  {o.status === 'rechazada' && o.lastError && <p className="mt-1 text-xs text-red-700">{o.lastError}. Quedó guardada para que el administrador la registre a mano.</p>}
                </div>
                <Badge tone={LABEL[o.status].tone}>{LABEL[o.status].text}</Badge>
                <Button size="sm" variant="ghost" icon={<Printer className="size-4" />} onClick={() => openTicket(`local-${o.id}`)}>Ticket</Button>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

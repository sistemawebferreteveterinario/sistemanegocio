import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { ArrowLeft, Ban } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { Dialog } from '@/components/ui/Dialog'
import { TextAreaField } from '@/components/ui/Field'
import { Table, TableWrap, Td, Th, Tr } from '@/components/ui/Table'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { cashKey } from '@/features/pos/shared'
import { toUserMessage } from '@/lib/errors'
import { formatDate, formatDateTime, formatMoney, formatQty } from '@/lib/format'
import { fetchPurchase, purchaseCode, voidPurchase } from './purchases.service'

export function PurchaseDetailPage() {
  const { id = '' } = useParams()
  const store = useStore()
  const { can } = useAuth()
  const sym = store.currency_symbol
  const q = useQuery({ queryKey: ['purchase', id], queryFn: () => fetchPurchase(id), enabled: !!id })
  const [voiding, setVoiding] = useState(false)
  if (q.isLoading) return <Spinner />
  if (q.error || !q.data) return <Alert tone="error">{toUserMessage(q.error)}</Alert>
  const p = q.data
  const voided = p.status === 'voided'
  const code = purchaseCode(p.purchase_number)

  return (
    <>
      <Link to="/compras" className="mb-3 inline-flex items-center gap-1 text-sm text-gray-500 hover:text-ink"><ArrowLeft className="size-4" /> Compras</Link>
      <PageHeader title={`Compra ${code}`} description={`${formatDate(`${p.purchase_date}T12:00:00Z`, store.timezone)} · registrada por ${p.user_name} el ${formatDateTime(p.created_at, store.timezone)}`}
        actions={!voided && can('purchases.manage') && <Button variant="danger" icon={<Ban className="size-4" />} onClick={() => setVoiding(true)}>Anular</Button>} />
      {voided && (
        <Alert tone="error" title="Compra anulada" className="mb-4">
          {formatDateTime(p.voided_at, store.timezone)} por {p.voided_by_name || 'usuario'} · Motivo: {p.void_reason}
        </Alert>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <Card>
          <TableWrap>
            <Table>
              <thead><tr><Th>#</Th><Th>Producto</Th><Th>Presentación</Th><Th className="text-right">Cantidad</Th><Th className="text-right">Costo unit.</Th><Th className="text-right">Importe</Th></tr></thead>
              <tbody>
                {p.items.map((i) => (
                  <Tr key={i.id}>
                    <Td className="text-gray-500">{i.line_no}</Td>
                    <Td><Link to={`/productos/${i.product_id}`} className="font-medium hover:underline">{i.product_name}</Link></Td>
                    <Td>{i.unit_name}</Td>
                    <Td className="whitespace-nowrap text-right tabular">{formatQty(i.quantity)}{Number(i.unit_factor) !== 1 && <span className="block text-xs text-gray-500">= {formatQty(i.base_quantity)} base</span>}</Td>
                    <Td className="whitespace-nowrap text-right tabular">{formatMoney(i.unit_cost, sym)}</Td>
                    <Td className="whitespace-nowrap text-right font-medium tabular">{formatMoney(i.line_total, sym)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableWrap>
        </Card>
        <Card className="h-fit space-y-2 p-4 text-sm">
          <div className="flex justify-between"><span className="text-gray-600">Estado</span>{voided ? <Badge tone="danger">Anulada</Badge> : <Badge tone="success">Confirmada</Badge>}</div>
          <div className="flex justify-between gap-3"><span className="text-gray-600">Proveedor</span><span className="text-right">{p.supplier_name ?? 'Sin proveedor'}</span></div>
          <div className="flex justify-between"><span className="text-gray-600">Documento</span><span>{p.document_number ?? '—'}</span></div>
          <div className="flex justify-between"><span className="text-gray-600">Pago</span><span>{p.paid_from_cash ? 'Efectivo de caja' : 'Fuera de caja'}</span></div>
          <div className="flex justify-between border-t border-line pt-2 text-base font-semibold"><span>Total</span><span className="tabular">{formatMoney(p.total, sym)}</span></div>
          {p.notes && <p className="whitespace-pre-wrap border-t border-line pt-2 text-gray-600">{p.notes}</p>}
        </Card>
      </div>
      {voiding && <VoidPurchaseDialog storeId={store.store_id} id={p.id} code={code} paidFromCash={p.paid_from_cash} onClose={() => setVoiding(false)} />}
    </>
  )
}

function VoidPurchaseDialog({ storeId, id, code, paidFromCash, onClose }: { storeId: string; id: string; code: string; paidFromCash: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const m = useSafeMutation({
    mutationFn: () => voidPurchase(storeId, id, reason.trim()),
    onSuccess: () => {
      toast.success(`Compra ${code} anulada.`)
      void qc.invalidateQueries({ queryKey: ['purchase', id] })
      void qc.invalidateQueries({ queryKey: ['purchases', storeId] })
      void qc.invalidateQueries({ queryKey: ['products', storeId] })
      void qc.invalidateQueries({ queryKey: cashKey(storeId) })
      onClose()
    },
  })
  const submit = () => {
    if (reason.trim().length < 3) return setError('Indique el motivo de la anulación.')
    setError(null)
    m.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={m.isPending} title={`Anular compra ${code}`}
      description="Se descuenta del inventario lo que entró con esta compra y se recalcula el costo. Si la mercadería ya se vendió, no se puede anular."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="danger" onClick={submit} loading={m.isPending} icon={<Ban className="size-4" />}>Anular compra</Button></>}>
      <div className="space-y-4">
        {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
        {paidFromCash && <Alert tone="warning">El efectivo pagado se reintegra a su caja abierta como ingreso.</Alert>}
        <TextAreaField label="Motivo" required value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoFocus />
      </div>
    </Dialog>
  )
}

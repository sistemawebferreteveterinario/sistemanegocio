import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { ArrowLeft, Ban, Printer } from 'lucide-react'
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
import { toUserMessage } from '@/lib/errors'
import { formatDate, formatDateTime, formatMoney, formatQty } from '@/lib/format'
import { cashKey, openTicket } from '@/features/pos/shared'
import { fetchSale, fetchSaleCosts, PAYMENT_LABEL, TYPE_LABEL, voidSale } from './sales.service'

export function SaleDetailPage() {
  const { id = '' } = useParams()
  const store = useStore()
  const { can } = useAuth()
  const sym = store.currency_symbol
  const sale = useQuery({ queryKey: ['sale', id], queryFn: () => fetchSale(id), enabled: !!id })
  const showCost = can('products.view_cost')
  const costs = useQuery({ queryKey: ['sale-costs', id], queryFn: () => fetchSaleCosts(id), enabled: showCost && !!sale.data })
  const [voiding, setVoiding] = useState(false)

  if (sale.isLoading) return <Spinner />
  if (sale.error || !sale.data) return <Alert tone="error">{toUserMessage(sale.error)}</Alert>
  const s = sale.data
  const costByLine = new Map(costs.data?.lines.map((l) => [l.line_no, l]) ?? [])
  const voided = s.status === 'voided'

  return (
    <>
      <Link to="/ventas" className="mb-3 inline-flex items-center gap-1 text-sm text-gray-500 hover:text-ink"><ArrowLeft className="size-4" /> Ventas</Link>
      <PageHeader
        title={`Venta ${s.invoice_code}`}
        description={`${formatDateTime(s.created_at, store.timezone)} · ${s.seller_name}`}
        actions={<>
          <Button variant="secondary" icon={<Printer className="size-4" />} onClick={() => openTicket(s.id)}>{voided ? 'Ver ticket' : 'Reimprimir ticket'}</Button>
          {!voided && can('sales.void') && <Button variant="danger" icon={<Ban className="size-4" />} onClick={() => setVoiding(true)}>Anular</Button>}
        </>}
      />
      {voided && (
        <Alert tone="error" title="Venta anulada" className="mb-4">
          {formatDateTime(s.voided_at, store.timezone)} por {s.voided_by_name || 'usuario'} · Motivo: {s.void_reason}
        </Alert>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card>
          <TableWrap>
            <Table>
              <thead><tr><Th>#</Th><Th>Producto</Th><Th>Presentación</Th><Th className="text-right">Cant.</Th><Th className="text-right">Precio</Th><Th className="text-right">Desc.</Th><Th className="text-right">Total</Th>{showCost && <Th className="text-right">Costo</Th>}</tr></thead>
              <tbody>
                {s.items.map((i) => (
                  <Tr key={i.id}>
                    <Td className="text-gray-500">{i.line_no}</Td>
                    <Td><span className="font-medium">{i.product_name}</span><span className="block text-xs text-gray-500">{i.product_sku}</span></Td>
                    <Td>{i.unit_name}</Td>
                    <Td className="whitespace-nowrap text-right tabular">{formatQty(i.quantity)}</Td>
                    <Td className="whitespace-nowrap text-right tabular">{formatMoney(i.unit_price, sym)}</Td>
                    <Td className="whitespace-nowrap text-right tabular">{Number(i.discount_amount) > 0 ? formatMoney(i.discount_amount, sym) : '—'}</Td>
                    <Td className="whitespace-nowrap text-right tabular font-medium">{formatMoney(i.line_total, sym)}</Td>
                    {showCost && <Td className="whitespace-nowrap text-right tabular text-gray-600">{costByLine.has(i.line_no) ? formatMoney(costByLine.get(i.line_no)?.cost_total, sym) : '…'}</Td>}
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableWrap>
        </Card>
        <div className="space-y-4">
          <Card className="space-y-2 p-4 text-sm">
            <Row label="Estado">{voided ? <Badge tone="danger">Anulada</Badge> : <Badge tone="success">Completada</Badge>}</Row>
            <Row label="Tipo">{TYPE_LABEL[s.sale_type] ?? s.sale_type}</Row>
            <Row label="Cliente">{s.customer_name ?? 'Consumidor final'}</Row>
            <hr className="border-line" />
            <Row label="Subtotal">{formatMoney(s.subtotal, sym)}</Row>
            {Number(s.discount_total) > 0 && <Row label="Descuentos">−{formatMoney(s.discount_total, sym)}</Row>}
            <Row label="Total" strong>{formatMoney(s.total, sym)}</Row>
            {s.payments.map((p) => (
              <Row key={p.id} label={`${PAYMENT_LABEL[p.method] ?? p.method}${p.reference ? ` (${p.reference})` : ''}`}>{formatMoney(p.amount, sym)}</Row>
            ))}
            {Number(s.change_amount) > 0 && <Row label="Recibido / vuelto">{formatMoney(s.cash_received, sym)} / {formatMoney(s.change_amount, sym)}</Row>}
            {Number(s.credit_amount) > 0 && <>
              <Row label="Al crédito" strong>{formatMoney(s.credit_amount, sym)}</Row>
              {s.due_date && <Row label="Vence">{formatDate(`${s.due_date}T12:00:00Z`, store.timezone)}</Row>}
              {s.customer_new_balance !== null && <Row label="Saldo del cliente">{formatMoney(s.customer_prev_balance, sym)} → {formatMoney(s.customer_new_balance, sym)}</Row>}
            </>}
            {showCost && costs.data && <>
              <hr className="border-line" />
              <Row label="Costo">{formatMoney(costs.data.cost_total, sym)}</Row>
              <Row label="Utilidad" strong>{formatMoney(costs.data.profit, sym)}</Row>
            </>}
            {showCost && costs.error && <Alert tone="error">{toUserMessage(costs.error)}</Alert>}
          </Card>
          {s.notes && <Card className="p-4 text-sm"><p className="mb-1 font-medium">Notas</p><p className="whitespace-pre-wrap text-gray-600">{s.notes}</p></Card>}
        </div>
      </div>
      {voiding && <VoidDialog storeId={store.store_id} saleId={s.id} invoice={s.invoice_code} hasCash={s.payments.some((p) => p.method === 'cash')} onClose={() => setVoiding(false)} />}
    </>
  )
}

function Row({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return <div className={`flex justify-between gap-3 ${strong ? 'font-semibold' : ''}`}><span className="text-gray-600">{label}</span><span className="whitespace-nowrap text-right tabular">{children}</span></div>
}

function VoidDialog({ storeId, saleId, invoice, hasCash, onClose }: { storeId: string; saleId: string; invoice: string; hasCash: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const mutation = useSafeMutation({
    mutationFn: () => voidSale(storeId, saleId, reason.trim()),
    onSuccess: () => {
      toast.success(`Venta ${invoice} anulada.`)
      void qc.invalidateQueries({ queryKey: ['sale', saleId] })
      void qc.invalidateQueries({ queryKey: ['sales', storeId] })
      void qc.invalidateQueries({ queryKey: cashKey(storeId) })
      void qc.invalidateQueries({ queryKey: ['products', storeId] })
      void qc.invalidateQueries({ queryKey: ['pos-products', storeId] })
      onClose()
    },
  })
  const submit = () => {
    if (reason.trim().length < 3) return setError('Indique el motivo de la anulación.')
    setError(null)
    mutation.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={mutation.isPending} title={`Anular venta ${invoice}`}
      description="Se devuelve el inventario y se revierte el crédito. Esta acción queda auditada y no se puede deshacer."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button variant="danger" onClick={submit} loading={mutation.isPending} icon={<Ban className="size-4" />}>Anular venta</Button></>}>
      <div className="space-y-4">
        {(error || mutation.error) && <Alert tone="error">{error ?? toUserMessage(mutation.error)}</Alert>}
        {hasCash && <Alert tone="warning">El efectivo cobrado se registrará como devolución en su caja abierta.</Alert>}
        <TextAreaField label="Motivo" required value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoFocus />
      </div>
    </Dialog>
  )
}

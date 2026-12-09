import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { ArrowLeft, Ban, Boxes, CreditCard, History, Landmark, Pencil, Printer, RotateCcw, Wallet } from 'lucide-react'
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
import { withinEditWindow } from './editSale'
import { buildResellCart, posCartHasLines, savePosCart } from './resell'
import { fetchSale, fetchSaleCosts, PAYMENT_LABEL, TYPE_LABEL, voidSale, type SaleDetail } from './sales.service'

export function SaleDetailPage() {
  const { id = '' } = useParams()
  const store = useStore()
  const { can } = useAuth()
  const sym = store.currency_symbol
  const sale = useQuery({ queryKey: ['sale', id], queryFn: () => fetchSale(id), enabled: !!id })
  const showCost = can('products.view_cost')
  const costs = useQuery({ queryKey: ['sale-costs', id], queryFn: () => fetchSaleCosts(id), enabled: showCost && !!sale.data })
  const [params] = useSearchParams()
  const [voiding, setVoiding] = useState(() => params.get('anular') === '1')
  const [resellBusy, setResellBusy] = useState(false)
  const navigate = useNavigate()
  const toast = useToast()

  if (sale.isLoading) return <Spinner />
  if (sale.error || !sale.data) return <Alert tone="error">{toUserMessage(sale.error)}</Alert>
  const s = sale.data
  const costByLine = new Map(costs.data?.lines.map((l) => [l.line_no, l]) ?? [])
  const voided = s.status === 'voided'
  const edited = voided && !!s.replaced_by_sale_id
  const canEdit = !voided && can('sales.edit') && withinEditWindow(s.created_at)
  // Factura anulada por error: sus productos vuelven al punto de venta como venta nueva.
  const employeeSale = (s.notes ?? '').startsWith('Lo llevó el empleado')
  const canResell = voided && !edited && !employeeSale && can('sales.create') && s.items.length > 0
  const resell = async () => {
    if (posCartHasLines(store.store_id) && !window.confirm('En «Vender» hay productos sin cobrar. ¿Cambiarlos por los de esta factura?')) return
    setResellBusy(true)
    try {
      const c = await buildResellCart(store.store_id, s)
      if (c.lines.length === 0) { toast.error('Ninguno de esos productos está disponible para vender.'); return }
      savePosCart(store.store_id, c)
      toast.success(`Productos de ${s.invoice_code} en «Vender», con los precios de hoy. Cóbrela como venta nueva.${c.skipped.length ? ` No se agregaron (ya no están activos): ${c.skipped.join(', ')}.` : ''}`)
      navigate('/pos')
    } catch (e) { toast.error(toUserMessage(e)) } finally { setResellBusy(false) }
  }

  return (
    <>
      <Link to="/ventas" className="mb-3 inline-flex items-center gap-1 text-sm text-gray-500 hover:text-ink"><ArrowLeft className="size-4" /> Ventas</Link>
      <PageHeader
        title={`Venta ${s.invoice_code}`}
        description={`${formatDateTime(s.created_at, store.timezone)} · ${s.seller_name}`}
        actions={<>
          <Button variant="secondary" icon={<Printer className="size-4" />} onClick={() => openTicket(s.id, !voided, toast)}>{voided ? 'Ver ticket' : 'Reimprimir ticket'}</Button>
          {canEdit && <Button variant="secondary" icon={<Pencil className="size-4" />} onClick={() => navigate(`/ventas/${s.id}/editar`)} data-testid="edit-sale">Editar venta</Button>}
          {canResell && <Button icon={<RotateCcw className="size-4" />} onClick={() => void resell()} loading={resellBusy} data-testid="resell-sale">Volver a vender</Button>}
          {!voided && can('sales.void') && <Button variant="danger" icon={<Ban className="size-4" />} onClick={() => setVoiding(true)}>Anular</Button>}
        </>}
      />
      {s.replaces_sale_id && (
        <Alert tone="info" title="Venta corregida" className="mb-4">
          Reemplaza a la venta <Link to={`/ventas/${s.replaces_sale_id}`} className="font-medium underline">{s.replaces_invoice}</Link>
          {s.edited_by_name ? `, corregida por ${s.edited_by_name}` : ''}.
        </Alert>
      )}
      {edited && (
        <Alert tone="warning" title="Esta venta fue editada" className="mb-4">
          <span className="flex items-center gap-1.5"><History className="size-4 shrink-0" aria-hidden="true" />
            {formatDateTime(s.voided_at, store.timezone)} por {s.voided_by_name || 'usuario'} · {s.void_reason}</span>
          <Link to={`/ventas/${s.replaced_by_sale_id}`} className="mt-1 inline-block font-medium underline">Ver la versión vigente: {s.replaced_by_invoice}</Link>
        </Alert>
      )}
      {voided && !edited && (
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
            <Row label="Estado">{edited ? <Badge tone="neutral">Editada</Badge> : voided ? <Badge tone="danger">Anulada</Badge> : s.replaces_sale_id ? <Badge tone="brand">Corregida</Badge> : <Badge tone="success">Completada</Badge>}</Row>
            <Row label="Tipo">{TYPE_LABEL[s.sale_type] ?? s.sale_type}</Row>
            <Row label="Cliente">{s.customer_name ?? 'Consumidor final'}</Row>
            <hr className="border-line" />
            <Row label="Subtotal">{formatMoney(s.subtotal, sym)}</Row>
            {Number(s.discount_total) > 0 && <Row label="Descuentos">−{formatMoney(s.discount_total, sym)}</Row>}
            <Row label="Total" strong>{formatMoney(s.total, sym)}</Row>
            {s.payments.map((p) => (
              <div key={p.id}>
                <Row label={`${PAYMENT_LABEL[p.method] ?? p.method}${p.reference ? ` (${p.reference})` : ''}`}>{formatMoney(p.amount, sym)}</Row>
                {p.bank_account_name && <p className="flex items-center gap-1 text-xs text-gray-500"><Landmark className="size-3" aria-hidden="true" /> Entró a {p.bank_account_name}</p>}
              </div>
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
              <Row label="Ganancia" strong>{formatMoney(costs.data.profit, sym)}</Row>
            </>}
            {showCost && costs.error && <Alert tone="error">{toUserMessage(costs.error)}</Alert>}
          </Card>
          {s.notes && <Card className="p-4 text-sm"><p className="mb-1 font-medium">Notas</p><p className="whitespace-pre-wrap text-gray-600">{s.notes}</p></Card>}
        </div>
      </div>
      {voiding && <VoidDialog storeId={store.store_id} sale={s} currency={sym} onClose={() => setVoiding(false)} />}
    </>
  )
}

function Row({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return <div className={`flex justify-between gap-3 ${strong ? 'font-semibold' : ''}`}><span className="text-gray-600">{label}</span><span className="whitespace-nowrap text-right tabular">{children}</span></div>
}

/** Lo que la anulación va a cambiar, calculado desde la venta para que el usuario confirme sabiendo. */
function voidImpact(s: SaleDetail) {
  const sum = (m: string) => s.payments.filter((p) => p.method === m).reduce((t, p) => t + Number(p.amount), 0)
  const banks = s.payments.filter((p) => p.bank_account_id).map((p) => ({ name: p.bank_account_name ?? 'Cuenta bancaria', amount: Number(p.amount) }))
  return { cash: sum('cash'), banks, credit: Number(s.credit_amount), items: s.items }
}

function VoidDialog({ storeId, sale, currency, onClose }: { storeId: string; sale: SaleDetail; currency: string; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const im = voidImpact(sale)
  const blocked = sale.paid_on_credit > 0
  const mutation = useSafeMutation({
    mutationFn: () => voidSale(storeId, sale.id, reason.trim()),
    onSuccess: () => {
      toast.success(`Venta ${sale.invoice_code} anulada.`)
      // Todo lo que la anulación cambia: venta, caja, inventario, bancos, cliente y reportes.
      for (const key of [['sale', sale.id], ['sales', storeId], cashKey(storeId), ['products', storeId], ['pos-products', storeId],
        ['banks', storeId], ['customers', storeId], ['customer-detail'], ['cash-movements'], ['cash-session'], ['dashboard'], ['reports']]) {
        void qc.invalidateQueries({ queryKey: key })
      }
      onClose()
    },
  })
  const submit = () => {
    if (reason.trim().length < 3) return setError('Indique el motivo de la anulación.')
    setError(null)
    mutation.mutate()
  }
  const fm = (n: number) => formatMoney(n, currency)
  return (
    <Dialog open onClose={onClose} busy={mutation.isPending} size="lg" title={`Anular venta ${sale.invoice_code}`}
      description="Revise lo que va a cambiar. La anulación queda en la auditoría con su usuario y no se puede deshacer."
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button>
        <Button variant="danger" onClick={submit} loading={mutation.isPending} disabled={blocked} icon={<Ban className="size-4" />}>Anular venta</Button></>}>
      <div className="space-y-4">
        {(error || mutation.error) && <Alert tone="error">{error ?? toUserMessage(mutation.error)}</Alert>}
        {blocked && (
          <Alert tone="warning" title="Primero anule los abonos">
            El cliente ya abonó {fm(sale.paid_on_credit)} a esta factura. Anule esos abonos desde la ficha del cliente y luego anule la venta.
          </Alert>
        )}
        <ul className="divide-y divide-line rounded-lg border border-line text-sm">
          <ImpactRow icon={Boxes} title="El inventario regresa">
            {im.items.map((i) => `${formatQty(i.quantity)} ${i.unit_name} de ${i.product_name}`).join(' · ')}
          </ImpactRow>
          {im.cash > 0 && (
            <ImpactRow icon={Wallet} title={`Su caja baja ${fm(im.cash)}`}>Se registra como devolución de efectivo en su caja abierta (entregue el dinero al cliente).</ImpactRow>
          )}
          {im.banks.map((b, n) => (
            <ImpactRow key={n} icon={Landmark} title={`El banco baja ${fm(b.amount)}`}>Reverso en {b.name} (devuelva el pago por tarjeta o transferencia).</ImpactRow>
          ))}
          {im.credit > 0 && (
            <ImpactRow icon={CreditCard} title={`Se cancela el crédito de ${fm(im.credit)}`}>La deuda de {sale.customer_name ?? 'el cliente'} baja en ese monto.</ImpactRow>
          )}
          <ImpactRow icon={Ban} title="La venta queda como «Anulada»">Sigue visible para consulta, pero deja de sumar en ventas, ganancias y reportes.</ImpactRow>
        </ul>
        <TextAreaField label="Motivo" required value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoFocus placeholder="Ej.: el cliente devolvió la mercadería" />
      </div>
    </Dialog>
  )
}

function ImpactRow({ icon: Icon, title, children }: { icon: typeof Ban; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3 px-3 py-2.5">
      <Icon className="mt-0.5 size-4 shrink-0 text-gray-500" aria-hidden="true" />
      <div className="min-w-0"><p className="font-medium">{title}</p><p className="text-gray-600">{children}</p></div>
    </li>
  )
}

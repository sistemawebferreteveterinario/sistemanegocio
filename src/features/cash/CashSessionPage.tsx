import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Printer, Undo2 } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { Table, TableWrap, Td, Th, Tr } from '@/components/ui/Table'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney } from '@/lib/format'
import { cn } from '@/lib/cn'
import { fetchMovements, fetchSession, isReturnable, MOVEMENT_LABEL, type CashMovement } from './cash.service'
import { ReturnWithdrawalDialog } from './ReturnWithdrawalDialog'
import { openCashReport, refLink } from './shared'
import { printVerb } from '@/desktop/platform'
import { BackLink } from '@/components/ui/BackLink'

export function CashSessionPage() {
  const { id = '' } = useParams()
  const store = useStore()
  const { can } = useAuth()
  const [returning, setReturning] = useState<CashMovement | null>(null)
  const sym = store.currency_symbol
  const s = useQuery({ queryKey: ['cash-session', id], queryFn: () => fetchSession(id), enabled: !!id })
  const movs = useQuery({ queryKey: ['cash-movements', id], queryFn: () => fetchMovements(id), enabled: !!id })
  if (s.isLoading) return <Spinner />
  if (s.error || !s.data) return <Alert tone="error">{toUserMessage(s.error)}</Alert>
  const d = s.data
  const diff = d.difference

  return (
    <>
      <BackLink fallback="/caja" label="Volver a Caja" />
      <PageHeader title={`${d.register_name} · ${d.opened_by_name ?? ''}`}
        description={`Abierta ${formatDateTime(d.opened_at, store.timezone)}${d.closed_at ? ` · cerrada ${formatDateTime(d.closed_at, store.timezone)} por ${d.closed_by_name ?? ''}` : ''}`}
        actions={<Button variant="secondary" icon={<Printer className="size-4" />} onClick={() => openCashReport(d.session_id)}>{printVerb()} {d.status === 'closed' ? 'arqueo' : 'corte parcial'}</Button>} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card>
          {movs.isLoading ? <Spinner className="m-6" /> : movs.error ? <Alert tone="error" className="m-4">{toUserMessage(movs.error)}</Alert> : (
            <TableWrap>
              <Table>
                <thead><tr><Th>Hora</Th><Th>Tipo</Th><Th>Detalle</Th><Th className="hidden 2xl:table-cell">Usuario</Th><Th className="text-right">Monto</Th><Th /></tr></thead>
                <tbody>
                  <Tr><Td className="w-28 text-xs text-gray-600">{formatDateTime(d.opened_at, store.timezone)}</Td><Td>Fondo inicial</Td><Td>{d.notes ?? ''}</Td><Td className="hidden 2xl:table-cell">{d.opened_by_name}</Td><Td className="whitespace-nowrap text-right tabular">{formatMoney(d.opening_amount, sym)}</Td><Td /></Tr>
                  {movs.data?.map((m) => {
                    const href = refLink(m)
                    return (
                      <Tr key={m.id} className={m.returned ? 'opacity-60' : undefined}>
                        <Td className="w-28 text-xs text-gray-600">{formatDateTime(m.created_at, store.timezone)}</Td>
                        <Td className="whitespace-nowrap">{MOVEMENT_LABEL[m.movement_type] ?? m.movement_type} {m.returned && <Badge tone="neutral">Devuelto</Badge>}</Td>
                        <Td className="min-w-40">{href ? <Link to={href} className="hover:underline">{m.description}</Link> : m.description}</Td>
                        <Td className="hidden text-gray-600 2xl:table-cell">{m.user_name}</Td>
                        <Td className={cn('whitespace-nowrap text-right font-medium tabular', m.amount < 0 && 'text-red-600', m.returned && 'line-through')}>{formatMoney(m.amount, sym)}</Td>
                        <Td className="whitespace-nowrap text-right">
                          {!m.returned && isReturnable(m) && can('cash.manage') && (
                            <Button size="sm" variant="ghost" title="Devolver este dinero a la caja" aria-label={`Devolver a la caja ${m.description ?? ''}`} data-testid="return-withdrawal"
                              icon={<Undo2 className="size-4 text-emerald-700" />} onClick={() => setReturning(m)}><span className="hidden xl:inline">Devolver</span></Button>
                          )}
                        </Td>
                      </Tr>
                    )
                  })}
                </tbody>
              </Table>
            </TableWrap>
          )}
        </Card>
        <Card className="h-fit space-y-2 p-4 text-sm">
          <div className="flex justify-between"><span className="text-gray-600">Estado</span>{d.status === 'open' ? <Badge tone="success">Abierta</Badge> : <Badge>Cerrada</Badge>}</div>
          {([['Fondo inicial', d.opening_amount], ['Ventas en efectivo', d.cash_sales], ['Abonos en efectivo', d.cash_payments], ['Dinero metido', d.income], ['Dinero sacado', d.expense], ['Anulado de otros días', d.refunds]] as const).map(([l, v]) => (
            <div key={l} className="flex justify-between"><span className="text-gray-600">{l}</span><span className="tabular">{formatMoney(v, sym)}</span></div>
          ))}
          <div className="flex justify-between border-t border-line pt-2 font-semibold"><span>Efectivo esperado</span><span className="tabular">{formatMoney(d.closing_expected ?? d.expected_amount, sym)}</span></div>
          {d.status === 'closed' && <>
            <div className="flex justify-between font-semibold"><span>Contado</span><span className="tabular">{formatMoney(d.counted_amount, sym)}</span></div>
            <div className={cn('flex justify-between font-semibold', diff !== null && diff < 0 && 'text-red-600', diff !== null && diff > 0 && 'text-amber-700')}>
              <span>{diff === 0 ? 'Cuadrada' : diff !== null && diff < 0 ? 'Faltante' : 'Sobrante'}</span><span className="tabular">{formatMoney(diff, sym)}</span>
            </div>
            {d.close_notes && <p className="whitespace-pre-wrap border-t border-line pt-2 text-gray-600">{d.close_notes}</p>}
          </>}
          <p className="border-t border-line pt-2 text-xs text-gray-500">{d.sales_count} ventas · tarjeta {formatMoney(d.card_total, sym)} · transferencia {formatMoney(d.transfer_total, sym)} · crédito {formatMoney(d.credit_total, sym)}</p>
        </Card>
      </div>
      {returning && <ReturnWithdrawalDialog storeId={store.store_id} currency={sym} onClose={() => setReturning(null)}
        movement={{ id: returning.id, amount: returning.amount, description: returning.description, employee: returning.reference_type === 'employee_charge' }} />}
    </>
  )
}

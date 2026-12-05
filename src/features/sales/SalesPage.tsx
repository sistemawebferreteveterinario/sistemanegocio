import { useDeferredValue, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, ClipboardList, Search, ShoppingCart } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { SelectField, TextField } from '@/components/ui/Field'
import { Table, TableWrap, Td, Th, Tr } from '@/components/ui/Table'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney } from '@/lib/format'
import { fetchSales, TYPE_LABEL, type SaleFilters } from './sales.service'

const PAGE_SIZE = 25

export function SalesPage() {
  const store = useStore()
  const { can } = useAuth()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<SaleFilters['status']>('all')
  const [type, setType] = useState<SaleFilters['type']>('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(0)
  const deferred = useDeferredValue(search)
  const filters: SaleFilters = { search: deferred, status, type, from, to, page, pageSize: PAGE_SIZE }
  const sales = useQuery({
    queryKey: ['sales', store.store_id, filters],
    queryFn: () => fetchSales(store.store_id, filters, store.timezone),
    placeholderData: keepPreviousData,
  })
  const total = sales.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const reset = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(0) }
  const sym = store.currency_symbol

  return (
    <>
      <PageHeader
        title="Ventas"
        description={can('sales.view_all') ? 'Todas las ventas del establecimiento.' : 'Sus ventas registradas.'}
        actions={can('sales.create') && <Button icon={<ShoppingCart className="size-4" />} onClick={() => navigate('/pos')}>Nueva venta</Button>}
      />
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative">
          <TextField label="Factura" type="search" value={search} onChange={(e) => reset(setSearch)(e.target.value)} placeholder="Código" className="pl-9" />
          <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-gray-400" aria-hidden="true" />
        </div>
        <SelectField label="Estado" value={status} onChange={(e) => reset(setStatus)(e.target.value as SaleFilters['status'])}>
          <option value="all">Todas</option><option value="completed">Completadas</option><option value="voided">Anuladas</option>
        </SelectField>
        <SelectField label="Tipo" value={type} onChange={(e) => reset(setType)(e.target.value as SaleFilters['type'])}>
          <option value="all">Todos</option><option value="cash">Contado</option><option value="credit">Crédito</option><option value="mixed">Mixta</option>
        </SelectField>
        <TextField label="Desde" type="date" value={from} onChange={(e) => reset(setFrom)(e.target.value)} />
        <TextField label="Hasta" type="date" value={to} onChange={(e) => reset(setTo)(e.target.value)} />
      </Card>
      <Card>
        {sales.isLoading ? <Spinner className="m-6" /> : sales.error ? <Alert tone="error" className="m-4">{toUserMessage(sales.error)}</Alert> : total === 0 ? (
          <EmptyState icon={ClipboardList} title="Sin ventas" description="No hay ventas con estos filtros." />
        ) : (
          <>
            <TableWrap>
              <Table>
                <thead><tr><Th>Factura</Th><Th>Fecha</Th><Th>Cliente</Th><Th>Vendedor</Th><Th>Tipo</Th><Th className="text-right">Total</Th><Th className="text-right">Crédito</Th><Th>Estado</Th></tr></thead>
                <tbody>
                  {sales.data?.rows.map((s) => (
                    <Tr key={s.id} className="cursor-pointer" onClick={() => navigate(`/ventas/${s.id}`)}>
                      <Td className="font-medium"><Link to={`/ventas/${s.id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">{s.invoice_code}</Link></Td>
                      <Td className="whitespace-nowrap text-gray-600">{formatDateTime(s.created_at, store.timezone)}</Td>
                      <Td>{s.customer_name ?? <span className="text-gray-400">Consumidor final</span>}</Td>
                      <Td className="text-gray-600">{s.seller_name}</Td>
                      <Td>{TYPE_LABEL[s.sale_type] ?? s.sale_type}</Td>
                      <Td className="text-right tabular font-medium">{formatMoney(s.total, sym)}</Td>
                      <Td className="text-right tabular">{Number(s.credit_amount) > 0 ? formatMoney(s.credit_amount, sym) : '—'}</Td>
                      <Td>{s.status === 'voided' ? <Badge tone="danger">Anulada</Badge> : <Badge tone="success">Completada</Badge>}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableWrap>
            <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm text-gray-600">
              <span>{total} ventas</span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" aria-label="Página anterior" disabled={page === 0} onClick={() => setPage((p) => p - 1)} icon={<ChevronLeft className="size-4" />} />
                <span className="tabular">{page + 1} / {pages}</span>
                <Button size="sm" variant="secondary" aria-label="Página siguiente" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} icon={<ChevronRight className="size-4" />} />
              </div>
            </div>
          </>
        )}
      </Card>
    </>
  )
}

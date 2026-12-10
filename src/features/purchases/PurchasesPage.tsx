import { useDeferredValue, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Plus, Search, Truck } from 'lucide-react'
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
import { useListState } from '@/lib/useListState'
import { toUserMessage } from '@/lib/errors'
import { formatDate, formatMoney } from '@/lib/format'
import { fetchPurchases, fetchSuppliers, purchaseCode, type PurchaseFilters } from './purchases.service'

const PAGE_SIZE = 25

export function PurchasesPage() {
  const store = useStore()
  const { can } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [search, setSearch] = useListState('compras.buscar', '')
  const [supplierId, setSupplierId] = useState(params.get('proveedor') ?? '')
  const [status, setStatus] = useListState<PurchaseFilters['status']>('compras.estado', 'all')
  const [from, setFrom] = useListState('compras.desde', '')
  const [to, setTo] = useListState('compras.hasta', '')
  const [page, setPage] = useListState('compras.pagina', 0)
  const deferred = useDeferredValue(search)
  const suppliers = useQuery({ queryKey: ['supplier-options', store.store_id], queryFn: () => fetchSuppliers(store.store_id, '', 'all'), enabled: can('suppliers.view') })
  const filters: PurchaseFilters = { search: deferred, supplierId, status, from, to, page, pageSize: PAGE_SIZE }
  const list = useQuery({ queryKey: ['purchases', store.store_id, filters], queryFn: () => fetchPurchases(store.store_id, filters), placeholderData: keepPreviousData })
  const total = list.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const reset = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(0) }
  const sym = store.currency_symbol

  return (
    <>
      <PageHeader title="Compras" description="Entradas de mercadería al inventario y su costo."
        actions={can('purchases.manage') && <Button icon={<Plus className="size-4" />} onClick={() => navigate('/compras/nueva')}>Nueva compra</Button>} />
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="relative">
          <TextField label="N.º de factura" type="search" value={search} onChange={(e) => reset(setSearch)(e.target.value)} placeholder="Documento del proveedor" className="pl-9" />
          <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-gray-400" aria-hidden="true" />
        </div>
        <SelectField label="Proveedor" value={supplierId} onChange={(e) => reset(setSupplierId)(e.target.value)}>
          <option value="">Todos</option>
          {suppliers.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </SelectField>
        <SelectField label="Estado" value={status} onChange={(e) => reset(setStatus)(e.target.value as PurchaseFilters['status'])}>
          <option value="all">Todas</option><option value="confirmed">Confirmadas</option><option value="voided">Anuladas</option>
        </SelectField>
        <TextField label="Desde" type="date" value={from} onChange={(e) => reset(setFrom)(e.target.value)} />
        <TextField label="Hasta" type="date" value={to} onChange={(e) => reset(setTo)(e.target.value)} />
      </Card>
      <Card>
        {list.isLoading ? <Spinner className="m-6" /> : list.error ? <Alert tone="error" className="m-4">{toUserMessage(list.error)}</Alert> : total === 0 ? (
          <EmptyState icon={Truck} title="Sin compras" description="No hay compras con estos filtros." />
        ) : (
          <>
            <TableWrap>
              <Table>
                <thead><tr><Th>Compra</Th><Th>Fecha</Th><Th>Proveedor</Th><Th>Documento</Th><Th>Registró</Th><Th className="text-right">Total</Th><Th>Estado</Th></tr></thead>
                <tbody>
                  {list.data?.rows.map((p) => (
                    <Tr key={p.id} className="cursor-pointer" onClick={() => navigate(`/compras/${p.id}`)}>
                      <Td className="whitespace-nowrap font-medium"><Link to={`/compras/${p.id}`} onClick={(e) => e.stopPropagation()} className="hover:underline">{purchaseCode(p.purchase_number)}</Link></Td>
                      <Td className="whitespace-nowrap text-gray-600">{formatDate(`${p.purchase_date}T12:00:00Z`, store.timezone)}</Td>
                      <Td>{p.supplier_name ?? <span className="text-gray-400">Sin proveedor</span>}</Td>
                      <Td>{p.document_number ?? '—'}</Td>
                      <Td className="text-gray-600">{p.user_name}</Td>
                      <Td className="whitespace-nowrap text-right font-medium tabular">{formatMoney(p.total, sym)}</Td>
                      <Td className="space-x-1 whitespace-nowrap">
                        {p.status === 'voided' ? <Badge tone="danger">Anulada</Badge> : <Badge tone="success">Confirmada</Badge>}
                        {p.paid_from_cash && <Badge>Pagada con caja</Badge>}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableWrap>
            <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm text-gray-600">
              <span>{total} compras</span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" aria-label="Página anterior" disabled={page === 0} onClick={() => setPage((x) => x - 1)} icon={<ChevronLeft className="size-4" />} />
                <span className="tabular">{page + 1} / {pages}</span>
                <Button size="sm" variant="secondary" aria-label="Página siguiente" disabled={page + 1 >= pages} onClick={() => setPage((x) => x + 1)} icon={<ChevronRight className="size-4" />} />
              </div>
            </div>
          </>
        )}
      </Card>
    </>
  )
}

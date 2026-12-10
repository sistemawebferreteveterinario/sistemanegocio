import { useDeferredValue } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Search, UserPlus, Users } from 'lucide-react'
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
import { formatMoney } from '@/lib/format'
import { customerKeys, fetchCustomers, type CustomerFilters } from './customers.service'
import { CustomerFormDialog } from './CustomerDialogs'

const PAGE_SIZE = 25

export function CustomersPage() {
  const store = useStore()
  const { can } = useAuth()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useListState('clientes.buscar', '')
  const [status, setStatus] = useListState<CustomerFilters['status']>('clientes.estado', 'active')
  const [debt, setDebt] = useListState<CustomerFilters['debt']>('clientes.deuda', 'all')
  const [page, setPage] = useListState('clientes.pagina', 0)
  const deferred = useDeferredValue(search)
  const creating = params.get('nuevo') === '1' && can('customers.manage')
  const filters: CustomerFilters = { search: deferred, status, debt, page, pageSize: PAGE_SIZE }
  const list = useQuery({
    queryKey: [...customerKeys.all(store.store_id), filters],
    queryFn: () => fetchCustomers(store.store_id, filters),
    placeholderData: keepPreviousData,
  })
  const total = list.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const reset = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(0) }
  const sym = store.currency_symbol

  return (
    <>
      <PageHeader
        title="Clientes"
        description="Datos de contacto, límites de crédito y saldos."
        actions={can('customers.manage') && (
          <Button icon={<UserPlus className="size-4" />} onClick={() => setParams({ nuevo: '1' })}>Nuevo cliente</Button>
        )}
      />
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-3">
        <div className="relative">
          <TextField label="Buscar" type="search" value={search} onChange={(e) => reset(setSearch)(e.target.value)} placeholder="Nombre, teléfono o cédula" className="pl-9" />
          <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-gray-400" aria-hidden="true" />
        </div>
        <SelectField label="Crédito" value={debt} onChange={(e) => reset(setDebt)(e.target.value as CustomerFilters['debt'])}>
          <option value="all">Todos</option><option value="with_balance">Con saldo pendiente</option><option value="overdue">En mora</option><option value="blocked">Crédito bloqueado</option>
        </SelectField>
        <SelectField label="Estado" value={status} onChange={(e) => reset(setStatus)(e.target.value as CustomerFilters['status'])}>
          <option value="active">Activos</option><option value="inactive">Inactivos</option><option value="all">Todos</option>
        </SelectField>
      </Card>
      <Card>
        {list.isLoading ? <Spinner className="m-6" /> : list.error ? <Alert tone="error" className="m-4">{toUserMessage(list.error)}</Alert> : total === 0 ? (
          <EmptyState icon={Users} title="Sin clientes" description={search || debt !== 'all' ? 'No hay clientes con estos filtros.' : 'Registre su primer cliente.'} />
        ) : (
          <>
            <TableWrap>
              <Table>
                <thead><tr><Th>Cliente</Th><Th>Teléfono</Th><Th className="text-right">Límite</Th><Th className="text-right">Saldo</Th><Th className="text-right">Vencido</Th><Th>Estado</Th></tr></thead>
                <tbody>
                  {list.data?.rows.map((c) => (
                    <Tr key={c.id} className="cursor-pointer" onClick={() => navigate(`/clientes/${c.id}`)}>
                      <Td>
                        <Link to={`/clientes/${c.id}`} onClick={(e) => e.stopPropagation()} className="font-medium hover:underline">{c.full_name}</Link>
                        {c.id_number && <span className="block text-xs text-gray-500">{c.id_number}</span>}
                      </Td>
                      <Td className="whitespace-nowrap text-gray-600">{c.phone ?? '—'}</Td>
                      <Td className="whitespace-nowrap text-right tabular">{c.credit_limit > 0 ? formatMoney(c.credit_limit, sym) : <span className="text-gray-400">Contado</span>}</Td>
                      <Td className="whitespace-nowrap text-right font-medium tabular">{c.balance > 0 ? formatMoney(c.balance, sym) : '—'}</Td>
                      <Td className="whitespace-nowrap text-right tabular">{c.overdue_amount > 0 ? <span className="font-medium text-red-600">{formatMoney(c.overdue_amount, sym)}</span> : '—'}</Td>
                      <Td className="space-x-1 whitespace-nowrap">
                        {!c.active && <Badge>Inactivo</Badge>}
                        {c.credit_blocked && <Badge tone="danger">Bloqueado</Badge>}
                        {c.is_overdue && <Badge tone="warning">En mora</Badge>}
                        {c.active && !c.credit_blocked && !c.is_overdue && <Badge tone="success">Al día</Badge>}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableWrap>
            <div className="flex items-center justify-between border-t border-line px-4 py-3 text-sm text-gray-600">
              <span>{total} clientes</span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" aria-label="Página anterior" disabled={page === 0} onClick={() => setPage((p) => p - 1)} icon={<ChevronLeft className="size-4" />} />
                <span className="tabular">{page + 1} / {pages}</span>
                <Button size="sm" variant="secondary" aria-label="Página siguiente" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} icon={<ChevronRight className="size-4" />} />
              </div>
            </div>
          </>
        )}
      </Card>
      {creating && (
        <CustomerFormDialog storeId={store.store_id} customer={null} onClose={() => setParams({})} onSaved={(id) => navigate(`/clientes/${id}`, { replace: true })} />
      )}
    </>
  )
}

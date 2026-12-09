import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Banknote, Package, UserRound } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { useStore } from '@/features/auth/useAuth'
import { offlineStoreId } from '@/desktop/offlineContext'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney } from '@/lib/format'
import { fetchMyCharges, myChargesKey } from './employees.service'
import { CashDialog, ProductDialog } from './EmployeesPage'

/**
 * El empleado anota lo que él mismo lleva (producto o dinero). Solo agrega:
 * no puede borrar ni ve a los demás empleados ni su pago.
 */
export function MyChargesPage() {
  const store = useStore()
  const sym = store.currency_symbol
  const offline = !!offlineStoreId()
  const [dialog, setDialog] = useState<'product' | 'cash' | null>(null)
  const q = useQuery({ queryKey: myChargesKey(store.store_id), queryFn: () => fetchMyCharges(store.store_id), enabled: !offline })
  const me = q.data?.employee ?? null
  const list = (q.data?.charges ?? []).filter((c) => !c.sale_voided)
  const products = list.filter((c) => c.kind === 'product').reduce((a, c) => a + c.amount, 0)
  const cash = list.filter((c) => c.kind === 'cash').reduce((a, c) => a + c.amount, 0)

  return (
    <div>
      <PageHeader title="Lo que llevo" description="Anote aquí lo que usted toma de la tienda. Se le descuenta de su pago. Una vez anotado no se puede borrar." />
      {offline && <Alert tone="info">Para anotar se necesita internet.</Alert>}
      {q.isLoading && <Spinner className="m-6" />}
      {q.error && <Alert tone="error">{toUserMessage(q.error)}</Alert>}
      {q.data && !me && (
        <Card><EmptyState icon={UserRound} title="Su usuario no está vinculado a un empleado"
          description="Pídale al administrador que en «Empleados» edite su ficha y elija su usuario." /></Card>
      )}
      {me && (
        <div className="space-y-4">
          <Card className="p-4">
            <p className="font-semibold">{me.full_name}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button icon={<Package className="size-4" />} onClick={() => setDialog('product')} disabled={offline || !me.active} data-testid="self-product">Llevé producto</Button>
              <Button variant="secondary" icon={<Banknote className="size-4" />} onClick={() => setDialog('cash')} disabled={offline || !me.active} data-testid="self-cash">Saqué dinero</Button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 text-sm" data-testid="self-totals">
              <div className="rounded-lg bg-mist p-3"><p className="text-gray-600">Productos sin pagar</p><p className="text-lg font-bold tabular">{formatMoney(products, sym)}</p></div>
              <div className="rounded-lg bg-mist p-3"><p className="text-gray-600">Dinero sin pagar</p><p className="text-lg font-bold tabular">{formatMoney(cash, sym)}</p></div>
            </div>
          </Card>
          <Card>
            <p className="border-b border-line px-4 py-3 font-semibold">Anotado (todavía no descontado)</p>
            {list.length === 0 ? <p className="px-4 py-6 text-center text-sm text-gray-500">Nada anotado.</p> : (
              <ul className="divide-y divide-line text-sm" data-testid="self-list">
                {list.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-2">
                    <span className="min-w-0">
                      <Badge tone={c.kind === 'product' ? 'neutral' : 'warning'}>{c.kind === 'product' ? 'Producto' : 'Dinero'}</Badge>{' '}
                      {c.description}{c.invoice_code ? ` · ${c.invoice_code}` : ''}
                      <span className="block text-xs text-gray-500">{formatDateTime(c.at, store.timezone)}</span>
                    </span>
                    <span className="shrink-0 font-medium tabular">{formatMoney(c.amount, sym)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
      {me && dialog === 'product' && <ProductDialog employee={me} onClose={() => setDialog(null)} />}
      {me && dialog === 'cash' && <CashDialog employee={me} onClose={() => setDialog(null)} />}
    </div>
  )
}

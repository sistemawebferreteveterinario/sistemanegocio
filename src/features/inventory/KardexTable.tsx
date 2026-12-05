import { Link } from 'react-router-dom'
import { Badge } from '@/components/ui/Badge'
import { Table, TableWrap, Td, Th, Tr } from '@/components/ui/Table'
import { formatDateTime, formatMoney, formatQty } from '@/lib/format'
import { MOVEMENT_LABELS } from '@/features/dashboard/labels'
import type { KardexRow } from '@/features/catalog/catalog.service'

interface Props {
  rows: KardexRow[]
  costVisible: boolean
  showProduct: boolean
  timeZone: string
  currency: string
}

export function KardexTable({ rows, costVisible, showProduct, timeZone, currency }: Props) {
  return (
    <TableWrap>
      <Table>
        <thead>
          <tr>
            <Th>Fecha</Th>
            {showProduct && <Th>Producto</Th>}
            <Th>Movimiento</Th>
            <Th className="text-right">Cantidad</Th>
            <Th className="text-right">Saldo</Th>
            {costVisible && <Th className="hidden text-right lg:table-cell">Costo unit.</Th>}
            <Th className="hidden md:table-cell">Detalle</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <Tr key={m.id}>
              <Td className="whitespace-nowrap text-gray-600">{formatDateTime(m.created_at, timeZone)}</Td>
              {showProduct && (
                <Td>
                  <Link to={`/productos/${m.product_id}`} className="font-medium hover:underline">{m.product_name}</Link>
                  <p className="text-xs text-gray-500">{m.sku}</p>
                </Td>
              )}
              <Td><Badge tone={m.quantity > 0 ? 'success' : 'warning'}>{MOVEMENT_LABELS[m.movement_type] ?? m.movement_type}</Badge></Td>
              <Td className={`text-right tabular font-medium ${m.quantity > 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                {m.quantity > 0 ? '+' : ''}{formatQty(m.quantity)} {m.unit_symbol}
                {m.presentation_name && m.unit_quantity !== null && (
                  <p className="text-xs font-normal text-gray-500">{formatQty(m.unit_quantity)} × {m.presentation_name}</p>
                )}
              </Td>
              <Td className="text-right tabular">{formatQty(m.balance_after)} {m.unit_symbol}</Td>
              {costVisible && <Td className="hidden text-right tabular text-gray-600 lg:table-cell">{formatMoney(m.unit_cost, currency)}</Td>}
              <Td className="hidden max-w-xs md:table-cell">
                <p className="truncate text-gray-700" title={m.reason ?? undefined}>{m.reason ?? '—'}</p>
                <p className="text-xs text-gray-500">{m.created_by_name ?? 'Sistema'}</p>
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </TableWrap>
  )
}

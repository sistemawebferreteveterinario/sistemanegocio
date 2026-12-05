import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Table, TableWrap, Td, Th, Tr } from './Table'

export interface Column<T> {
  header: string
  cell: (row: T) => ReactNode
  align?: 'left' | 'right'
  /**
   * Papel de la columna en la vista de celular (tarjetas):
   * title = encabezado de la tarjeta, value = monto destacado a la derecha,
   * detail = fila «etiqueta: valor» (por defecto), hide = no se muestra.
   */
  mobile?: 'title' | 'value' | 'detail' | 'hide'
  className?: string
}

interface Props<T> {
  rows: T[]
  columns: Column<T>[]
  rowKey: (row: T) => string
  onRowClick?: (row: T) => void
  footer?: ReactNode[]
  /** Clase extra por fila (p. ej. resaltar faltantes). */
  rowClassName?: (row: T) => string | undefined
}

/** Tabla en escritorio y tarjetas legibles en celular, con los mismos datos. */
export function DataTable<T>({ rows, columns, rowKey, onRowClick, footer, rowClassName }: Props<T>) {
  const title = columns.find((c) => c.mobile === 'title') ?? columns[0]!
  const value = columns.find((c) => c.mobile === 'value')
  const details = columns.filter((c) => c !== title && c !== value && c.mobile !== 'hide')
  return (
    <>
      <div className="hidden md:block print:block">
        <TableWrap>
          <Table>
            <thead><tr>{columns.map((c) => <Th key={c.header} className={cn(c.align === 'right' && 'text-right')}>{c.header}</Th>)}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <Tr key={rowKey(r)} className={cn(onRowClick && 'cursor-pointer', rowClassName?.(r))} onClick={onRowClick ? () => onRowClick(r) : undefined}>
                  {columns.map((c) => <Td key={c.header} className={cn(c.align === 'right' && 'whitespace-nowrap text-right tabular', c.className)}>{c.cell(r)}</Td>)}
                </Tr>
              ))}
            </tbody>
            {footer && (
              <tfoot><tr>{footer.map((f, i) => <Td key={i} className={cn('bg-mist/60 font-semibold', columns[i]?.align === 'right' && 'whitespace-nowrap text-right tabular')}>{f}</Td>)}</tr></tfoot>
            )}
          </Table>
        </TableWrap>
      </div>
      <ul className="divide-y divide-line md:hidden print:hidden">
        {rows.map((r) => {
          const content = (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 font-medium">{title.cell(r)}</div>
                {value && <div className="shrink-0 text-right font-semibold tabular">{value.cell(r)}</div>}
              </div>
              {details.length > 0 && (
                <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-sm">
                  {details.map((c) => (
                    <div key={c.header} className="contents">
                      <dt className="text-gray-500">{c.header}</dt>
                      <dd className={cn('min-w-0 text-right', c.align === 'right' && 'tabular')}>{c.cell(r)}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </>
          )
          return (
            <li key={rowKey(r)} className={rowClassName?.(r)}>
              {onRowClick
                ? <button type="button" className="block w-full px-4 py-3 text-left hover:bg-mist/50" onClick={() => onRowClick(r)}>{content}</button>
                : <div className="px-4 py-3">{content}</div>}
            </li>
          )
        })}
        {footer && value && (
          <li className="flex justify-between bg-mist/60 px-4 py-3 font-semibold">
            <span>{footer[0]}</span><span className="tabular">{footer[columns.indexOf(value)]}</span>
          </li>
        )}
      </ul>
    </>
  )
}

/**
 * Excel/PDF de las pantallas «Productos» e «Inventario»: la lista tal como
 * se ve con los filtros puestos, pero completa (todas las páginas).
 */
import type { DocContext } from './builders'
import type { DocColumn, ReportDoc } from './doc'

/** Lo que se usa de cada fila de v_product_list. */
export interface CatalogRow {
  sku: string | null
  barcode: string | null
  name: string | null
  category_name: string | null
  parent_category_name: string | null
  base_unit_symbol: string | null
  base_price: number | null
  quantity: number | null
  min_stock: number | null
  avg_cost: number | null
  track_inventory: boolean | null
  is_low: boolean | null
  active: boolean | null
}

const r2 = (n: number) => Math.round(n * 100) / 100
const num = (v: number | null | undefined) => Number(v ?? 0)
const category = (r: CatalogRow) => (r.category_name ? `${r.parent_category_name ? `${r.parent_category_name} › ` : ''}${r.category_name}` : 'Sin categoría')
const status = (r: CatalogRow) => (num(r.quantity) <= 0 ? 'Agotado' : r.is_low ? 'Reponer' : 'Bien')
/** Valor a costo: existencias negativas cuentan como cero. */
const costValue = (r: CatalogRow) => r2(Math.max(num(r.quantity), 0) * num(r.avg_cost))
const saleValue = (r: CatalogRow) => r2(Math.max(num(r.quantity), 0) * num(r.base_price))

const base = (ctx: DocContext, title: string, file: string) => ({
  fileBase: `${file}_${ctx.stamp}`, title, period: ctx.period, store: ctx.store, currency: ctx.currency,
  timeZone: ctx.timeZone, generatedAt: new Date(), generatedBy: ctx.generatedBy,
})

/** Lista del catálogo (pantalla Productos). */
export function catalogDoc(rows: CatalogRow[], ctx: DocContext, opts: { costVisible: boolean; filters?: string }): ReportDoc {
  const cost = opts.costVisible
  const columns: DocColumn[] = [
    { header: 'Código', kind: 'text', width: 12 }, { header: 'Producto', kind: 'text', width: 34 }, { header: 'Categoría', kind: 'text', width: 24 },
    { header: 'Unidad', kind: 'text', width: 8 }, { header: 'Precio', kind: 'money' },
    ...(cost ? [{ header: 'Costo prom.', kind: 'money' as const }] : []),
    { header: 'Existencia', kind: 'qty', width: 13 }, { header: 'Estado', kind: 'text', width: 11 }, { header: 'Cód. barras', kind: 'text', width: 16 },
  ]
  const stock = (r: CatalogRow): number | string => (r.track_inventory ? num(r.quantity) : 'No controla')
  return {
    ...base(ctx, 'Catálogo de productos', 'productos'),
    landscape: true,
    metrics: [
      { label: 'Productos', value: rows.length, kind: 'int' },
      { label: 'Activos', value: rows.filter((r) => r.active).length, kind: 'int' },
      { label: 'Por reponer', value: rows.filter((r) => r.track_inventory && (r.is_low || num(r.quantity) <= 0)).length, kind: 'int', hint: 'Agotados o bajo el mínimo' },
    ],
    tables: [{
      title: 'Productos',
      note: opts.filters ? `Filtros: ${opts.filters}. Precio por unidad base.` : 'Precio por unidad base.',
      columns,
      rows: rows.map((r) => [r.sku ?? '', r.name ?? '', category(r), r.base_unit_symbol ?? '', num(r.base_price),
        ...(cost ? [num(r.avg_cost)] : []), stock(r), r.active ? 'Activo' : 'Inactivo', r.barcode ?? '']),
    }],
  }
}

/** Existencias (pantalla Inventario). */
export function stockDoc(rows: CatalogRow[], ctx: DocContext, opts: { costVisible: boolean; filters?: string }): ReportDoc {
  const cost = opts.costVisible
  const toRestock = rows.filter((r) => r.is_low || num(r.quantity) <= 0)
  const columns: DocColumn[] = [
    { header: 'Código', kind: 'text', width: 12 }, { header: 'Producto', kind: 'text', width: 34 }, { header: 'Categoría', kind: 'text', width: 22 },
    { header: 'Existencia', kind: 'qty' }, { header: 'Unidad', kind: 'text', width: 8 }, { header: 'Mínimo', kind: 'qty' },
    { header: 'Estado', kind: 'text', width: 11 }, { header: 'Valor a precio de venta', kind: 'money', width: 18 },
    ...(cost ? [{ header: 'Costo prom.', kind: 'money' as const }, { header: 'Valor a costo', kind: 'money' as const }] : []),
  ]
  const row = (r: CatalogRow) => [r.sku ?? '', r.name ?? '', category(r), num(r.quantity), r.base_unit_symbol ?? '', num(r.min_stock), status(r),
    saleValue(r), ...(cost ? [num(r.avg_cost), costValue(r)] : [])]
  const totalSale = r2(rows.reduce((a, r) => a + saleValue(r), 0))
  const totalCost = r2(rows.reduce((a, r) => a + costValue(r), 0))
  return {
    ...base(ctx, 'Inventario', 'inventario'),
    landscape: true,
    metrics: [
      { label: 'Productos', value: rows.length, kind: 'int' },
      { label: 'Bajo el mínimo', value: rows.filter((r) => r.is_low && num(r.quantity) > 0).length, kind: 'int', hint: 'Conviene reponerlos' },
      { label: 'Agotados', value: rows.filter((r) => num(r.quantity) <= 0).length, kind: 'int' },
      { label: 'Valor a precio de venta', value: totalSale, kind: 'money' },
      ...(cost ? [{ label: 'Valor a costo', value: totalCost, kind: 'money' as const, hint: 'Existencias × costo promedio' }] : []),
    ],
    tables: [
      { title: 'Existencias', note: opts.filters ? `Filtros: ${opts.filters}.` : undefined, columns, rows: rows.map(row),
        totals: ['', 'Total', '', null, '', null, '', totalSale, ...(cost ? [null, totalCost] : [])] },
      ...(toRestock.length ? [{ title: 'Por reponer', note: 'Productos agotados o por debajo del mínimo.', columns, rows: toRestock.map(row) }] : []),
    ],
  }
}

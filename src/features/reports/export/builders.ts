/**
 * Arma el contenido de cada reporte para Excel/PDF a partir de los mismos
 * datos que devuelve el servidor para la pantalla.
 */
import type { CashReport, InventoryReport, ProductsReport, PurchasesReport, ReceivablesReport, SalesReport } from '../reports.service'
import { formatMoney } from '@/lib/format'
import { marginPct, type DocTable, type ReportDoc } from './doc'

export interface DocContext {
  store: string
  currency: string
  timeZone: string
  generatedBy: string
  /** Periodo legible o null (reportes al día). */
  period: string | null
  /** Sufijo del nombre de archivo, p. ej. 2026-12-01_a_2026-12-31. */
  stamp: string
}

const base = (ctx: DocContext, title: string, file: string): Omit<ReportDoc, 'metrics' | 'tables'> => ({
  fileBase: `${file}_${ctx.stamp}`, title, period: ctx.period, store: ctx.store, currency: ctx.currency,
  timeZone: ctx.timeZone, generatedAt: new Date(), generatedBy: ctx.generatedBy,
})

const r2 = (n: number) => Math.round(n * 100) / 100
const METHOD: Record<string, string> = { cash: 'Efectivo', card: 'Tarjeta', transfer: 'Transferencia' }
/** «1 venta», «3 ventas». */
const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
const sum = <T>(rows: T[], f: (r: T) => number | null | undefined) => r2(rows.reduce((a, r) => a + (f(r) ?? 0), 0))

type Day = SalesReport['by_day'][number]

/** Agrupa las ventas por día en meses (para periodos largos). */
export function salesByMonth(days: Day[]): Array<Omit<Day, 'day'> & { month: string }> {
  const m = new Map<string, Omit<Day, 'day'> & { month: string }>()
  for (const d of days) {
    const k = d.day.slice(0, 7)
    const cur = m.get(k) ?? { month: k, count: 0, total: 0, cash_total: 0, credit: 0, paid: 0, collections: 0, profit: d.profit === null ? null : 0 }
    cur.count += d.count
    cur.total = r2(cur.total + d.total)
    cur.cash_total = r2(cur.cash_total + d.cash_total)
    cur.credit = r2(cur.credit + d.credit)
    cur.paid = r2(cur.paid + d.paid)
    cur.collections = r2(cur.collections + d.collections)
    if (cur.profit !== null && d.profit !== null) cur.profit = r2(cur.profit + d.profit)
    m.set(k, cur)
  }
  return [...m.values()].sort((a, b) => a.month.localeCompare(b.month))
}

// ---------------------------------------------------------------------
export function salesDoc(d: SalesReport, ctx: DocContext): ReportDoc {
  const t = d.totals
  const cost = d.cost_visible
  const paidTotal = r2(d.by_method.cash + d.by_method.card + d.by_method.transfer + d.by_method.credit)
  const share = (v: number) => (paidTotal > 0 ? Math.round((v / paidTotal) * 1000) / 10 : 0)
  const tables: DocTable[] = [{
    title: 'Cómo pagaron',
    columns: [{ header: 'Forma de pago', kind: 'text', width: 30 }, { header: 'Monto', kind: 'money' }, { header: '% del total', kind: 'pct' }],
    rows: [
      ['Efectivo', d.by_method.cash, share(d.by_method.cash)],
      ['Tarjeta', d.by_method.card, share(d.by_method.card)],
      ['Transferencia', d.by_method.transfer, share(d.by_method.transfer)],
      ['Al crédito (por cobrar)', d.by_method.credit, share(d.by_method.credit)],
    ],
    totals: ['Total', paidTotal, paidTotal > 0 ? 100 : 0],
    note: d.collections.count > 0
      ? `Además se recibieron ${n(d.collections.count, 'abono', 'abonos')} de clientes por ${formatMoney(d.collections.total, ctx.currency)} (efectivo ${formatMoney(d.collections.cash, ctx.currency)}, tarjeta ${formatMoney(d.collections.card, ctx.currency)}, transferencia ${formatMoney(d.collections.transfer, ctx.currency)}). Los abonos no se suman a las ventas.`
      : undefined,
  }]
  const dayCols = [
    { header: 'Ventas', kind: 'int' as const }, { header: 'De contado', kind: 'money' as const }, { header: 'Al crédito', kind: 'money' as const },
    { header: 'Total vendido', kind: 'money' as const }, { header: 'Abonos', kind: 'money' as const }, { header: 'Cobrado', kind: 'money' as const },
    ...(cost ? [{ header: 'Ganancia cobrada', kind: 'money' as const }] : []),
  ]
  // Contado + Crédito = Total vendido; Contado + Abonos = Cobrado (igual que el panel).
  const dayRow = (x: Omit<Day, 'day'>) => [x.count, x.paid, x.credit, x.total, x.collections, r2(x.paid + x.collections), ...(cost ? [x.profit] : [])]
  const totalsRow = ['Total', t.count, t.paid, t.credit, t.total, d.collections.total, r2(t.paid + d.collections.total), ...(cost ? [t.profit] : [])]
  const months = salesByMonth(d.by_day)
  if (months.length > 1) {
    tables.push({
      title: 'Ventas por mes',
      columns: [{ header: 'Mes', kind: 'month', width: 18 }, ...dayCols],
      rows: months.map((m) => [m.month, ...dayRow(m)]),
      totals: totalsRow,
    })
  }
  tables.push({
    title: 'Ventas por día',
    columns: [{ header: 'Fecha', kind: 'date', width: 14 }, ...dayCols],
    rows: d.by_day.map((x) => [x.day, ...dayRow(x)]),
    totals: totalsRow,
    note: cost
      ? 'Solo aparecen los días con ventas o abonos. «De contado» incluye lo pagado al vender en las ventas con abono + crédito. «Ganancia cobrada»: la de lo vendido de contado ese día más la parte de cada abono recibido ese día.'
      : 'Solo aparecen los días con ventas o abonos. «De contado» incluye lo pagado al vender en las ventas con abono + crédito.',
  })
  tables.push({
    title: 'Ventas por vendedor',
    columns: [{ header: 'Vendedor', kind: 'text' }, { header: 'Ventas', kind: 'int' }, { header: 'Al crédito', kind: 'money' }, { header: 'Total vendido', kind: 'money' }, { header: '% del total', kind: 'pct' }],
    rows: d.by_seller.map((s) => [s.name ?? 'Usuario', s.count, s.credit, s.total, t.total > 0 ? Math.round((s.total / t.total) * 1000) / 10 : 0]),
    totals: ['Total', t.count, t.credit, t.total, t.total > 0 ? 100 : 0],
  })
  tables.push({
    title: 'Abonos recibidos',
    columns: [{ header: 'Fecha', kind: 'datetime', width: 18 }, { header: 'Recibo', kind: 'text' }, { header: 'Cliente', kind: 'text', width: 28 },
      { header: 'Forma de pago', kind: 'text' }, { header: 'Atendió', kind: 'text' }, { header: 'Monto', kind: 'money' }],
    rows: d.collections_list.map((c) => [c.at, c.code ?? `R-${String(c.number).padStart(6, '0')}`, c.customer ?? '', METHOD[c.method] ?? c.method, c.cashier ?? '', c.amount]),
    totals: ['Total', n(d.collections.count, 'abono', 'abonos'), '', '', '', d.collections.total],
    note: 'Pagos de clientes a sus créditos. Suman a lo cobrado, no son ventas nuevas.',
  })
  return {
    ...base(ctx, 'Reporte de ventas', 'ventas'),
    metrics: [
      { label: 'Ventas de contado', value: t.paid, kind: 'money', hint: 'Dinero recibido al vender' },
      { label: 'Abonos recibidos', value: d.collections.total, kind: 'money', hint: `${n(d.collections.count, 'abono', 'abonos')} de clientes a créditos` },
      { label: 'Cobrado total', value: r2(t.paid + d.collections.total), kind: 'money', hint: 'Contado + abonos: todo lo que entró' },
      { label: 'Vendido al crédito', value: t.credit, kind: 'money', hint: `${n(t.credit_count, 'venta', 'ventas')} al crédito · aún no cobrado` },
      ...(cost ? [
        { label: 'Ganancia cobrada', value: t.profit, kind: 'money' as const, hint: 'Contado + la parte de los abonos recibidos. El crédito suma cuando el cliente abona.' },
        { label: 'Ganancia que vino de abonos', value: t.profit_from_payments, kind: 'money' as const, hint: 'Incluida en la ganancia cobrada' },
        { label: 'Ganancia de lo vendido', value: t.profit_sales, kind: 'money' as const, hint: t.total > 0 ? `Cobrada o no · margen ${marginPct(t.profit_sales, t.total)?.toFixed(1)}%` : 'Cobrada o no' },
        { label: 'Ganancia por cobrar', value: t.profit_pending, kind: 'money' as const, hint: 'De las ventas al crédito de este periodo' },
      ] : []),
      { label: 'Descuentos', value: t.discounts, kind: 'money' },
      { label: 'Ventas anuladas', value: d.voided.total, kind: 'money', hint: `${n(d.voided.count, 'anulada', 'anuladas')} (no suman)` },
      ...(cost ? [{ label: 'Costo de lo vendido', value: t.cost, kind: 'money' as const, hint: 'A costo promedio' }] : []),
    ],
    tables,
  }
}

// ---------------------------------------------------------------------
export function productsDoc(d: ProductsReport, ctx: DocContext): ReportDoc {
  const cost = d.cost_visible
  const revenue = sum(d.products, (p) => p.revenue)
  const profit = cost ? sum(d.products, (p) => p.profit) : null
  return {
    ...base(ctx, 'Reporte de productos vendidos', 'productos'),
    landscape: cost,
    metrics: [
      { label: 'Total vendido', value: revenue, kind: 'money' },
      { label: 'Productos distintos', value: d.product_count, kind: 'int' },
      { label: 'Categorías', value: d.categories.length, kind: 'int' },
      ...(cost ? [{ label: 'Ganancia de lo vendido', value: profit, kind: 'money' as const, hint: `Margen ${marginPct(profit, revenue)?.toFixed(1) ?? '0.0'}% · incluye ventas al crédito aún no cobradas` }] : []),
    ],
    tables: [
      {
        title: 'Productos vendidos',
        note: 'Ordenados de mayor a menor venta. La cantidad está en la unidad base del producto.',
        columns: [
          { header: '#', kind: 'int', width: 6 }, { header: 'Código', kind: 'text', width: 12 }, { header: 'Producto', kind: 'text', width: 34 },
          { header: 'Categoría', kind: 'text', width: 20 }, { header: 'Cantidad', kind: 'qty' }, { header: 'Unidad', kind: 'text', width: 9 },
          { header: 'Vendido', kind: 'money' },
          ...(cost ? [{ header: 'Costo', kind: 'money' as const }, { header: 'Ganancia', kind: 'money' as const }, { header: 'Margen', kind: 'pct' as const }] : []),
        ],
        rows: d.products.map((p, i) => [i + 1, p.sku, p.name, p.category ?? 'Sin categoría', p.quantity, p.unit, p.revenue,
          ...(cost ? [p.cost, p.profit, marginPct(p.profit, p.revenue)] : [])]),
        totals: ['', '', 'Total', '', null, '', revenue, ...(cost ? [sum(d.products, (p) => p.cost), profit, marginPct(profit, revenue)] : [])],
      },
      {
        title: 'Ventas por categoría',
        columns: [{ header: 'Categoría', kind: 'text', width: 28 }, { header: 'Productos', kind: 'int' }, { header: 'Vendido', kind: 'money' },
          { header: '% de la venta', kind: 'pct' }, ...(cost ? [{ header: 'Ganancia', kind: 'money' as const }] : [])],
        rows: d.categories.map((c) => [c.category, c.products, c.revenue, revenue > 0 ? Math.round((c.revenue / revenue) * 1000) / 10 : 0, ...(cost ? [c.profit] : [])]),
        totals: ['Total', d.product_count, revenue, revenue > 0 ? 100 : 0, ...(cost ? [profit] : [])],
      },
    ],
  }
}

// ---------------------------------------------------------------------
export function inventoryDoc(d: InventoryReport, ctx: DocContext): ReportDoc {
  const cost = d.cost_visible
  const status = (r: InventoryReport['rows'][number]) => (r.stock <= 0 ? 'Agotado' : r.low ? 'Reponer' : 'Bien')
  const toRestock = d.rows.filter((r) => r.low || r.stock <= 0)
  const cols = [
    { header: 'Código', kind: 'text' as const, width: 12 }, { header: 'Producto', kind: 'text' as const, width: 34 }, { header: 'Categoría', kind: 'text' as const, width: 20 },
    { header: 'Existencia', kind: 'qty' as const }, { header: 'Unidad', kind: 'text' as const, width: 9 }, { header: 'Mínimo', kind: 'qty' as const },
    { header: 'Estado', kind: 'text' as const, width: 11 },
    ...(cost ? [{ header: 'Costo prom.', kind: 'money' as const }, { header: 'Valor', kind: 'money' as const }] : []),
  ]
  const row = (r: InventoryReport['rows'][number]) => [r.sku, r.name, r.category ?? 'Sin categoría', r.stock, r.unit, r.min_stock, status(r), ...(cost ? [r.avg_cost, r.value] : [])]
  return {
    ...base(ctx, 'Reporte de inventario', 'inventario'),
    landscape: cost,
    metrics: [
      { label: 'Productos con inventario', value: d.totals.products, kind: 'int' },
      { label: 'Bajo el mínimo', value: d.totals.low, kind: 'int', hint: 'Conviene reponerlos' },
      { label: 'Agotados', value: d.totals.out, kind: 'int' },
      ...(cost ? [{ label: 'Valor del inventario', value: d.totals.value, kind: 'money' as const, hint: 'A costo promedio' }] : []),
    ],
    tables: [
      { title: 'Existencias', columns: cols, rows: d.rows.map(row), totals: cost ? ['', 'Total', '', null, '', null, '', null, d.totals.value] : undefined },
      ...(toRestock.length ? [{ title: 'Por reponer', note: 'Productos agotados o por debajo del mínimo.', columns: cols, rows: toRestock.map(row) }] : []),
    ],
  }
}

// ---------------------------------------------------------------------
export function receivablesDoc(d: ReceivablesReport, ctx: DocContext): ReportDoc {
  const t = d.totals
  const overdue = r2(t.d30 + t.d60 + t.d90 + t.d90p)
  return {
    ...base(ctx, 'Cuentas por cobrar', 'cuentas_por_cobrar'),
    landscape: true,
    metrics: [
      { label: 'Total por cobrar', value: t.total, kind: 'money', hint: n(t.customers, 'cliente', 'clientes') },
      { label: 'Al día', value: t.current, kind: 'money', hint: 'Aún no vence' },
      { label: 'Vencido', value: overdue, kind: 'money' },
      { label: 'Más de 90 días', value: t.d90p, kind: 'money', hint: 'Difícil de cobrar' },
    ],
    tables: [{
      title: 'Saldos por cliente',
      note: 'Antigüedad según la fecha de vencimiento de cada factura.',
      columns: [
        { header: 'Cliente', kind: 'text', width: 30 }, { header: 'Teléfono', kind: 'text', width: 14 }, { header: 'Facturas', kind: 'int' },
        { header: 'Al día', kind: 'money' }, { header: '1-30 días', kind: 'money' }, { header: '31-60 días', kind: 'money' },
        { header: '61-90 días', kind: 'money' }, { header: 'Más de 90', kind: 'money' }, { header: 'Días de atraso', kind: 'int' }, { header: 'Total', kind: 'money' },
      ],
      rows: d.rows.map((r) => [r.name, r.phone ?? '', r.documents, r.current, r.d30, r.d60, r.d90, r.d90p, r.max_late, r.total]),
      totals: ['Total', '', sum(d.rows, (r) => r.documents), t.current, t.d30, t.d60, t.d90, t.d90p, null, t.total],
    }],
  }
}

// ---------------------------------------------------------------------
export function purchasesDoc(d: PurchasesReport, ctx: DocContext): ReportDoc {
  return {
    ...base(ctx, 'Reporte de compras', 'compras'),
    metrics: [
      { label: 'Total comprado', value: d.totals.total, kind: 'money', hint: n(d.totals.count, 'compra', 'compras') },
      { label: 'Pagado con efectivo de caja', value: d.totals.from_cash, kind: 'money' },
      { label: 'Proveedores', value: d.by_supplier.length, kind: 'int' },
    ],
    tables: [
      {
        title: 'Compras por proveedor',
        columns: [{ header: 'Proveedor', kind: 'text', width: 32 }, { header: 'Compras', kind: 'int' }, { header: 'Última compra', kind: 'date' }, { header: 'Total', kind: 'money' }],
        rows: d.by_supplier.map((s) => [s.name, s.count, s.last_date, s.total]),
        totals: ['Total', d.totals.count, null, d.totals.total],
      },
      {
        title: 'Productos comprados',
        columns: [{ header: 'Producto', kind: 'text', width: 34 }, { header: 'Cantidad', kind: 'qty' }, { header: 'Unidad', kind: 'text', width: 9 }, { header: 'Total', kind: 'money' }],
        rows: d.by_product.map((p) => [p.name, p.quantity, p.unit, p.total]),
        totals: ['Total', null, '', sum(d.by_product, (p) => p.total)],
      },
    ],
  }
}

// ---------------------------------------------------------------------
export function cashDoc(d: CashReport, ctx: DocContext): ReportDoc {
  const diffText = (v: number) => (v === 0 ? 'Cuadrada' : v < 0 ? 'Faltante' : 'Sobrante')
  return {
    ...base(ctx, 'Cierres de caja', 'cierres_de_caja'),
    landscape: true,
    metrics: [
      { label: 'Cierres', value: d.totals.sessions, kind: 'int', hint: `${d.totals.with_difference} con diferencia` },
      { label: 'Efectivo esperado', value: d.totals.expected, kind: 'money' },
      { label: 'Efectivo contado', value: d.totals.counted, kind: 'money' },
      { label: 'Faltantes', value: d.totals.shortage, kind: 'money' },
      { label: 'Sobrantes', value: d.totals.overage, kind: 'money' },
    ],
    tables: [{
      title: 'Detalle de cierres',
      columns: [
        { header: 'Caja', kind: 'text', width: 16 }, { header: 'Cajero', kind: 'text', width: 22 }, { header: 'Apertura', kind: 'datetime' }, { header: 'Cierre', kind: 'datetime' },
        { header: 'Fondo inicial', kind: 'money' }, { header: 'Esperado', kind: 'money' }, { header: 'Contado', kind: 'money' }, { header: 'Diferencia', kind: 'money' }, { header: 'Resultado', kind: 'text', width: 11 },
      ],
      rows: d.rows.map((r) => [r.register, r.cashier ?? '—', r.opened_at, r.closed_at, r.opening, r.expected, r.counted, r.difference, diffText(r.difference)]),
      totals: ['Total', '', null, null, sum(d.rows, (r) => r.opening), d.totals.expected, d.totals.counted, sum(d.rows, (r) => r.difference), ''],
    }],
  }
}

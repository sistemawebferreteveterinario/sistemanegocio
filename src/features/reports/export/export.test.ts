import { describe, expect, it } from 'vitest'
import { cashDoc, productsDoc, salesByMonth, salesDoc, type DocContext } from './builders'
import { formatValue, monthLabel, safeFileName } from './doc'
import { buildSheets, sheetName, toCell } from './xlsx'
import { buildPdf } from './pdf'
import type { SalesReport } from '../reports.service'
import { catalogDoc, stockDoc, type CatalogRow } from './catalogDocs'

const ctx: DocContext = { store: 'Agroveterinaria El Campo', currency: 'C$', timeZone: 'America/Managua', generatedBy: 'Ana', period: '1 ene 2026 al 31 dic 2026', stamp: '2026-01-01_a_2026-12-31' }

const day = (d: string, total: number, credit = 0, profit: number | null = total * 0.2) => ({ day: d, count: 2, total, cash_total: total - credit, credit, paid: total - credit, collections: 0, profit })
const sales: SalesReport = {
  cost_visible: true,
  totals: { count: 6, total: 1254, subtotal: 1254, discounts: 0, paid: 1054, credit: 200, cash_count: 5, cash_total: 1054, credit_count: 1, credit_sales_total: 200, average: 209, cost: 967.88, profit: 250.5, profit_sales: 286.12, profit_from_payments: 10, profit_pending: 45.62 },
  voided: { count: 1, total: 36 },
  edited: { count: 0 },
  by_method: { cash: 1054, card: 0, transfer: 0, credit: 200 },
  collections: { count: 1, total: 50, cash: 50, card: 0, transfer: 0 },
  by_day: [day('2026-01-15', 400), day('2026-01-20', 254, 200), day('2026-03-02', 600)],
  by_seller: [{ user_id: 'u1', name: 'Ana', count: 6, total: 1254, credit: 200 }],
  collections_list: [{ id: 'p1', number: 7, code: null, at: '2026-01-20T15:00:00Z', customer: 'Juan Pérez', method: 'cash', amount: 50, cashier: 'Ana' }],
}

describe('agrupación por mes', () => {
  it('suma los días de cada mes', () => {
    const m = salesByMonth(sales.by_day)
    expect(m.map((x) => x.month)).toEqual(['2026-01', '2026-03'])
    expect(m[0]).toMatchObject({ count: 4, total: 654, credit: 200, cash_total: 454 })
    expect(m[0]!.profit).toBeCloseTo(130.8, 2)
  })
  it('nombre del mes', () => expect(monthLabel('2026-12')).toBe('diciembre 2026'))
})

describe('reporte de ventas exportable', () => {
  const doc = salesDoc(sales, ctx)
  it('trae las cifras y tablas esperadas', () => {
    expect(doc.title).toBe('Reporte de ventas')
    expect(doc.metrics.find((m) => m.label === 'Ganancia cobrada')?.value).toBe(250.5)
    expect(doc.metrics.find((m) => m.label === 'Ganancia de lo vendido')?.value).toBe(286.12)
    expect(doc.metrics.find((m) => m.label === 'Ganancia por cobrar')?.value).toBe(45.62)
    expect(doc.tables.map((t) => t.title)).toEqual(['Cómo pagaron', 'Ventas por mes', 'Ventas por día', 'Ventas por vendedor', 'Abonos recibidos'])
    expect(doc.metrics.slice(0, 4).map((m) => [m.label, m.value])).toEqual([['Ventas de contado', 1054], ['Abonos recibidos', 50], ['Cobrado total', 1104], ['Vendido al crédito', 200]])
    expect(doc.tables[4]!.rows[0]).toEqual(['2026-01-20T15:00:00Z', 'R-000007', 'Juan Pérez', 'Efectivo', 'Ana', 50])
    const porDia = doc.tables[2]!
    expect(porDia.rows).toHaveLength(3)
    expect(porDia.totals?.[4]).toBe(1254)
    // Contado + Crédito = Total vendido; Contado + Abonos = Cobrado.
    expect(porDia.columns.map((c) => c.header).slice(1, 8)).toEqual(['Ventas', 'De contado', 'Al crédito', 'Total vendido', 'Abonos', 'Cobrado', 'Ganancia cobrada'])
    expect(porDia.totals?.slice(2, 7)).toEqual([1054, 200, 1254, 50, 1104])
    expect(porDia.rows[1]?.slice(2, 7)).toEqual([54, 200, 254, 0, 54])
  })
  it('sin permiso de costos no aparece la ganancia', () => {
    const d = salesDoc({ ...sales, cost_visible: false, totals: { ...sales.totals, cost: null, profit: null, profit_sales: null, profit_from_payments: null, profit_pending: null } }, ctx)
    expect(d.metrics.some((m) => m.label.includes('Ganancia'))).toBe(false)
    expect(d.tables.flatMap((t) => t.columns.map((c) => c.header))).not.toContain('Ganancia cobrada')
  })
})

describe('Excel', () => {
  it('celdas con tipo real: montos como número y fechas como fecha', () => {
    expect(toCell(1254.5, 'money', 'C$', 'America/Managua')).toMatchObject({ value: 1254.5, type: Number, format: '"C$" #,##0.00;-"C$" #,##0.00' })
    const d = toCell('2026-12-06', 'date', 'C$', 'America/Managua') as { value: Date }
    expect(d.value.toISOString()).toBe('2026-12-06T00:00:00.000Z')
    // 2026-12-07 00:53 UTC = 6 dic 6:53 p. m. en Managua
    const dt = toCell('2026-12-07T00:53:00Z', 'datetime', 'C$', 'America/Managua') as { value: Date }
    expect(dt.value.toISOString()).toBe('2026-12-06T18:53:00.000Z')
  })
  it('nombres de hoja válidos y sin repetir', () => {
    const used = new Set<string>()
    expect(sheetName('Ventas: por día/mes', used)).toBe('Ventas por día mes')
    expect(sheetName('Ventas: por día/mes', used)).toBe('Ventas por día mes 2')
    expect(sheetName('x'.repeat(40), new Set()).length).toBe(31)
  })
  it('una hoja de resumen más una por tabla, con totales al final', () => {
    const sheets = buildSheets(salesDoc(sales, ctx))
    expect(sheets.map((s) => s.sheet)).toEqual(['Resumen', 'Cómo pagaron', 'Ventas por mes', 'Ventas por día', 'Ventas por vendedor', 'Abonos recibidos'])
    const dia = sheets[3]!
    const last = dia.data[dia.data.length - 1]!
    expect(last[0]).toMatchObject({ value: 'Total', fontWeight: 'bold' })
    expect(dia.stickyRowsCount).toBe(6)
  })
})

describe('PDF', () => {
  it('genera un PDF de varias páginas con encabezado y numeración', () => {
    const many = { ...sales, by_day: Array.from({ length: 365 }, (_, i) => day(new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), 100 + i)) }
    const pdf = buildPdf(salesDoc(many, ctx))
    expect(pdf.getNumberOfPages()).toBeGreaterThan(3)
    const out = pdf.output()
    expect(out.startsWith('%PDF')).toBe(true)
  })
  it('cierres de caja y productos en hoja horizontal', () => {
    const cash = cashDoc({ totals: { sessions: 1, expected: 100, counted: 90, shortage: -10, overage: 0, with_difference: 1 },
      rows: [{ session_id: 's', register: 'Caja 1', cashier: 'Ana', opened_at: '2026-12-06T14:00:00Z', closed_at: '2026-12-07T00:00:00Z', opening: 50, expected: 100, counted: 90, difference: -10 }] }, ctx)
    expect(cash.landscape).toBe(true)
    expect(buildPdf(cash).internal.pageSize.getWidth()).toBeGreaterThan(buildPdf(cash).internal.pageSize.getHeight())
    const prod = productsDoc({ cost_visible: true, product_count: 1, products: [{ product_id: 'p', name: 'Pollo', sku: 'P1', category: null, unit: 'lb', quantity: 11.1111, revenue: 200, lines: 1, cost: 144.44, profit: 55.56 }], categories: [] }, ctx)
    expect(prod.tables[0]!.rows[0]).toEqual([1, 'P1', 'Pollo', 'Sin categoría', 11.1111, 'lb', 200, 144.44, 55.56, 27.8])
  })
})

describe('textos', () => {
  it('formatos y nombre de archivo', () => {
    expect(formatValue(null, 'money', 'C$', 'America/Managua')).toBe('—')
    expect(formatValue(19, 'pct', 'C$', 'America/Managua')).toBe('19.0%')
    expect(safeFileName('cuentas_por_cobrar_2026-12-06 (año)')).toBe('cuentas_por_cobrar_2026-12-06_ano')
  })
})

describe('Excel/PDF de Productos e Inventario', () => {
  const row = (o: Partial<CatalogRow>): CatalogRow => ({ sku: 'P1', barcode: null, name: 'Pollo', category_name: 'Carnes', parent_category_name: null,
    base_unit_symbol: 'lb', base_price: 50, quantity: 10, min_stock: 2, avg_cost: 30, track_inventory: true, is_low: false, active: true, ...o })
  const rows = [row({}), row({ sku: 'P2', name: 'Clavos', quantity: 1, is_low: true, category_name: null }), row({ sku: 'P3', name: 'Vacuna', quantity: -2, is_low: true }),
    row({ sku: 'S1', name: 'Servicio', track_inventory: false, quantity: 0, active: false })]
  it('inventario: estados, valores y totales; sin costo si no tiene permiso', () => {
    const d = stockDoc(rows.filter((r) => r.track_inventory), ctx, { costVisible: true, filters: 'solo bajo mínimo' })
    expect(d.tables[0]!.rows.map((r) => r[6])).toEqual(['Bien', 'Reponer', 'Agotado'])
    // Existencia negativa vale 0
    expect(d.tables[0]!.totals).toEqual(['', 'Total', '', null, '', null, '', 550, null, 330])
    expect(d.tables[1]!.rows).toHaveLength(2)
    expect(d.tables[0]!.note).toContain('solo bajo mínimo')
    const nc = stockDoc(rows, ctx, { costVisible: false })
    expect(nc.tables[0]!.columns.map((c) => c.header)).not.toContain('Costo prom.')
    expect(nc.metrics.some((m) => m.label === 'Valor a costo')).toBe(false)
  })
  it('catálogo: todas las filas, «No controla» y estado', () => {
    const d = catalogDoc(rows, ctx, { costVisible: false })
    expect(d.tables[0]!.rows).toHaveLength(4)
    expect(d.tables[0]!.rows[3]).toEqual(['S1', 'Servicio', 'Carnes', 'lb', 50, 'No controla', 'Inactivo', ''])
    expect(d.tables[0]!.rows[1]![2]).toBe('Sin categoría')
    expect(d.metrics.map((m) => m.value)).toEqual([4, 3, 2])
    expect(buildPdf(catalogDoc(rows, ctx, { costVisible: true })).output().startsWith('%PDF')).toBe(true)
    expect(buildSheets(d).map((s) => s.sheet)).toEqual(['Resumen', 'Productos'])
  })
})

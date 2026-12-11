import { z } from 'zod'
import { getSupabase } from '@/lib/supabase'

const num = z.coerce.number()
const nnum = z.coerce.number().nullable()

async function rpc<T>(fn: string, args: Record<string, unknown>, schema: z.ZodType<T>): Promise<T> {
  // Las funciones de reporte devuelven jsonb; el esquema valida la forma antes de mostrarla.
  const { data, error } = await (getSupabase().rpc as unknown as (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>)(fn, args)
  if (error) throw error
  return schema.parse(data)
}

// ---------------------------------------------------------------------
// Resumen de ventas (pantalla Ventas)
// ---------------------------------------------------------------------
export const salesTotalsSchema = z.object({
  scope: z.enum(['store', 'own']),
  count: num,
  total: num,
  cash_count: num,
  cash_total: num,
  credit_count: num,
  paid: num,
  credit: num,
  by_method: z.object({ cash: num, card: num, transfer: num }),
  /** Abonos de clientes del periodo (aparte de las ventas). */
  payments: z.object({ count: num, total: num, cash: num, card: num, transfer: num }).default({ count: 0, total: 0, cash: 0, card: 0, transfer: 0 }),
})
export type SalesTotals = z.infer<typeof salesTotalsSchema>
export const fetchSalesTotals = (storeId: string, from: string, to: string) =>
  rpc('sales_totals', { p_store_id: storeId, p_from: from, p_to: to }, salesTotalsSchema)

// ---------------------------------------------------------------------
// Ventas
// ---------------------------------------------------------------------
export const salesReportSchema = z.object({
  cost_visible: z.boolean(),
  totals: z.object({
    count: num, total: num, subtotal: num, discounts: num, paid: num, credit: num,
    cash_count: num, cash_total: num, credit_count: num, credit_sales_total: num, average: num,
    cost: nnum, profit: nnum,
    /** Ganancia de lo vendido en el periodo (cobrada o no), parte que vino de abonos y lo que falta cobrar. */
    profit_sales: nnum, profit_from_payments: nnum, profit_pending: nnum,
  }),
  voided: z.object({ count: num, total: num }),
  edited: z.object({ count: num }).default({ count: 0 }),
  by_method: z.object({ cash: num, card: num, transfer: num, credit: num }),
  collections: z.object({ count: num, total: num, cash: num, card: num, transfer: num }),
  by_day: z.array(z.object({ day: z.string(), count: num, total: num, cash_total: num, credit: num, paid: num.default(0), collections: num.default(0), profit: nnum })),
  by_seller: z.array(z.object({ user_id: z.string(), name: z.string().nullable(), count: num, total: num, credit: num })),
  /** Cada abono recibido en el periodo, aparte de las ventas. */
  collections_list: z.array(z.object({
    id: z.string(), number: num, code: z.string().nullable(), at: z.string(), customer: z.string().nullable(),
    method: z.string(), amount: num, cashier: z.string().nullable(),
  })).default([]),
})
export type SalesReport = z.infer<typeof salesReportSchema>
export const fetchSalesReport = (storeId: string, from: string, to: string) =>
  rpc('report_sales', { p_store_id: storeId, p_from: from, p_to: to }, salesReportSchema)

// ---------------------------------------------------------------------
// Productos
// ---------------------------------------------------------------------
export const productsReportSchema = z.object({
  cost_visible: z.boolean(),
  product_count: num,
  products: z.array(z.object({
    product_id: z.string(), name: z.string(), sku: z.string(), category: z.string().nullable(), unit: z.string(),
    quantity: num, revenue: num, lines: num, cost: nnum, profit: nnum,
  })),
  categories: z.array(z.object({ category: z.string(), revenue: num, products: num, profit: nnum })),
})
export type ProductsReport = z.infer<typeof productsReportSchema>
/** En pantalla se muestran los 200 más vendidos; al exportar se piden todos (hasta 5,000). */
export const fetchProductsReport = (storeId: string, from: string, to: string, limit = 200) =>
  rpc('report_products', { p_store_id: storeId, p_from: from, p_to: to, p_limit: limit }, productsReportSchema)

// ---------------------------------------------------------------------
// Inventario
// ---------------------------------------------------------------------
export const inventoryReportSchema = z.object({
  cost_visible: z.boolean(),
  totals: z.object({ products: num, low: num, out: num, value: nnum }),
  rows: z.array(z.object({
    product_id: z.string(), name: z.string(), sku: z.string(), category: z.string().nullable(), unit: z.string(),
    stock: num, min_stock: num, low: z.boolean(), avg_cost: nnum, value: nnum,
  })),
})
export type InventoryReport = z.infer<typeof inventoryReportSchema>
export const fetchInventoryReport = (storeId: string) => rpc('report_inventory', { p_store_id: storeId }, inventoryReportSchema)

// ---------------------------------------------------------------------
// Resumen del inventario (pantalla Inventario → Existencias)
// ---------------------------------------------------------------------
export const inventorySummarySchema = z.object({
  cost_visible: z.boolean(),
  products: num, in_stock: num, out: num, low: num,
  units: num, sale_value: num, cost_value: nnum,
})
export type InventorySummary = z.infer<typeof inventorySummarySchema>
export const fetchInventorySummary = (storeId: string) => rpc('inventory_summary', { p_store_id: storeId }, inventorySummarySchema)

// ---------------------------------------------------------------------
// Cartera (cuentas por cobrar)
// ---------------------------------------------------------------------
const aging = { current: num, d30: num, d60: num, d90: num, d90p: num, total: num }
export const receivablesReportSchema = z.object({
  as_of: z.string(),
  totals: z.object({ customers: num, ...aging }),
  rows: z.array(z.object({
    customer_id: z.string(), name: z.string(), phone: z.string().nullable(), ...aging, max_late: num, documents: num,
  })),
})
export type ReceivablesReport = z.infer<typeof receivablesReportSchema>
export const fetchReceivablesReport = (storeId: string) => rpc('report_receivables', { p_store_id: storeId }, receivablesReportSchema)

// ---------------------------------------------------------------------
// Compras
// ---------------------------------------------------------------------
export const purchasesReportSchema = z.object({
  totals: z.object({ count: num, total: num, from_cash: num }),
  by_supplier: z.array(z.object({ supplier_id: z.string().nullable(), name: z.string(), count: num, total: num, last_date: z.string() })),
  by_product: z.array(z.object({ product_id: z.string(), name: z.string(), unit: z.string(), quantity: num, total: num })),
})
export type PurchasesReport = z.infer<typeof purchasesReportSchema>
export const fetchPurchasesReport = (storeId: string, from: string, to: string) =>
  rpc('report_purchases', { p_store_id: storeId, p_from: from, p_to: to }, purchasesReportSchema)

// ---------------------------------------------------------------------
// Cierres de caja
// ---------------------------------------------------------------------
export const cashReportSchema = z.object({
  totals: z.object({ sessions: num, expected: num, counted: num, shortage: num, overage: num, with_difference: num }),
  rows: z.array(z.object({
    session_id: z.string(), register: z.string(), cashier: z.string().nullable(), opened_at: z.string(), closed_at: z.string(),
    opening: num, expected: num, counted: num, difference: num,
  })),
})
export type CashReport = z.infer<typeof cashReportSchema>
export const fetchCashReport = (storeId: string, from: string, to: string) =>
  rpc('report_cash', { p_store_id: storeId, p_from: from, p_to: to }, cashReportSchema)

// ---------------------------------------------------------------------
// Dinero sacado de caja (se descuenta de la ganancia)
// ---------------------------------------------------------------------
export const withdrawalsSchema = z.object({
  total: num,
  count: num,
  /** Lo que se eligió restar de la ganancia / lo que salió de lo vendido. */
  profit_total: num,
  sales_total: num,
  /** Salarios pagados a empleados (completos): también se restan de la ganancia. */
  payroll_total: num.default(0),
  payroll: z.array(z.object({ id: z.string(), at: z.string(), employee: z.string(), days: num, gross: num, products: num, cash: num, net: num })).default([]),
  /** Abonos del dueño por lo que se llevó: también se restan de la ganancia general. */
  owner_total: num.default(0),
  owner: z.array(z.object({ id: z.string(), at: z.string(), amount: num, notes: z.string().nullable() })).default([]),
  by_day: z.array(z.object({ day: z.string(), total: num })),
  list: z.array(z.object({ id: num, at: z.string(), amount: num, from_profit: z.boolean().default(true), description: z.string().nullable(), cashier: z.string().nullable() })),
})
export type Withdrawals = z.infer<typeof withdrawalsSchema>

/** «Sacar dinero» de la caja en el periodo (sin compras pagadas con caja ni depósitos al banco). */
export const fetchCashWithdrawals = (storeId: string, from: string, to: string) =>
  rpc('cash_withdrawals', { p_store_id: storeId, p_from: from, p_to: to }, withdrawalsSchema)

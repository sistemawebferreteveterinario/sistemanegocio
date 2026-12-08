import { getSupabase } from '@/lib/supabase'
import { AppError, unwrap } from '@/lib/errors'
import { dashboardSummarySchema, type DashboardSummary } from '@/types/domain'

/** Resumen del panel para un día (AAAA-MM-DD); sin día, el de hoy. */
export async function fetchDashboardSummary(storeId: string, day?: string): Promise<DashboardSummary> {
  const { data, error } = await getSupabase().rpc('dashboard_summary', day ? { p_store_id: storeId, p_date: day } : { p_store_id: storeId })
  if (error) throw error
  const parsed = dashboardSummarySchema.safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta del panel con formato inesperado.')
  return parsed.data
}

export async function fetchRecentSales(storeId: string) {
  return unwrap(
    await getSupabase()
      .from('sales')
      .select('id, invoice_code, total, sale_type, status, created_at, customer:customers(full_name)')
      .eq('store_id', storeId)
      .order('created_at', { ascending: false })
      .limit(6),
  )
}

export async function fetchRecentMovements(storeId: string) {
  return unwrap(
    await getSupabase()
      .from('inventory_movements')
      .select('id, movement_type, quantity, created_at, product:products(name, base_unit:units(symbol))')
      .eq('store_id', storeId)
      .order('created_at', { ascending: false })
      .limit(6),
  )
}

export async function fetchRecentPayments(storeId: string) {
  return unwrap(
    await getSupabase()
      .from('customer_payments')
      .select('id, payment_number, amount, method, status, created_at, customer:customers(full_name)')
      .eq('store_id', storeId)
      .order('created_at', { ascending: false })
      .limit(6),
  )
}

export async function fetchLowStock(storeId: string) {
  return unwrap(
    await getSupabase()
      .from('v_product_stock')
      .select('product_id, name, sku, quantity, min_stock, base_unit_symbol')
      .eq('store_id', storeId)
      .eq('active', true)
      .eq('is_low', true)
      .order('quantity', { ascending: true })
      .limit(6),
  )
}

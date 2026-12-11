import { z } from 'zod'
import { getSupabase } from '@/lib/supabase'
import { AppError } from '@/lib/errors'
import { needsInternet, offlineStoreId } from '@/desktop/offlineContext'

const num = z.coerce.number()
const overviewSchema = z.object({
  taken: num,
  paid: num,
  debt: num,
  takes: z.array(z.object({
    id: z.string(), at: z.string(), product_id: z.string(), product_name: z.string(), unit_name: z.string(),
    quantity: num, unit_cost: num, amount: num, voided: z.boolean(), void_reason: z.string().nullable(),
  })),
  payments: z.array(z.object({
    id: z.string(), at: z.string(), amount: num, notes: z.string().nullable(), voided: z.boolean(), void_reason: z.string().nullable(),
  })),
})
export type OwnerOverview = z.infer<typeof overviewSchema>
export type OwnerTake = OwnerOverview['takes'][number]
export type OwnerPayment = OwnerOverview['payments'][number]

export const ownerKey = (storeId: string) => ['owner-takes', storeId] as const

type Rpc = (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>
async function call(fn: string, args: Record<string, unknown>): Promise<unknown> {
  if (offlineStoreId()) throw needsInternet('anotar lo del dueño')
  const { data, error } = await (getSupabase().rpc as unknown as Rpc)(fn, args)
  if (error) throw error
  return data
}

export async function fetchOwnerOverview(storeId: string): Promise<OwnerOverview> {
  const parsed = overviewSchema.safeParse(await call('owner_overview', { p_store_id: storeId }))
  if (!parsed.success) throw new AppError('Respuesta con formato inesperado.')
  return parsed.data
}

export const ownerTakeProducts = (storeId: string, opId: string, items: Array<{ product_unit_id: string; quantity: number }>) =>
  call('owner_take_products', { p_store_id: storeId, p_client_op_id: opId, p_items: items })

export const ownerVoidTake = (storeId: string, takeId: string, reason: string) =>
  call('owner_void_take', { p_store_id: storeId, p_take_id: takeId, p_reason: reason.trim() || null })

export const ownerPay = (storeId: string, opId: string, amount: number, notes: string) =>
  call('owner_pay', { p_store_id: storeId, p_client_op_id: opId, p_amount: amount, p_notes: notes.trim() || null })

export const ownerVoidPayment = (storeId: string, paymentId: string, reason: string) =>
  call('owner_void_payment', { p_store_id: storeId, p_payment_id: paymentId, p_reason: reason.trim() || null })

/** Costo promedio por unidad base, para mostrar el total antes de anotar (el servidor calcula el definitivo). */
export async function fetchAvgCosts(storeId: string, productIds: string[]): Promise<Record<string, number>> {
  if (productIds.length === 0) return {}
  const { data, error } = await getSupabase().from('v_product_list').select('id, avg_cost').eq('store_id', storeId).in('id', productIds)
  if (error) throw error
  return Object.fromEntries((data ?? []).map((r) => [r.id as string, Number(r.avg_cost ?? 0)]))
}

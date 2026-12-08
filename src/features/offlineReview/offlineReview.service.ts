import { z } from 'zod'
import { getSupabase } from '@/lib/supabase'
import { needsInternet, offlineStoreId } from '@/desktop/offlineContext'

export const OFFLINE_KINDS = ['sale', 'payment', 'cash_open', 'cash_close', 'cash_movement'] as const
export type OfflineKind = (typeof OFFLINE_KINDS)[number]
export type ReviewState = 'pending' | 'reviewed' | 'problems' | 'all'

const num = z.union([z.number(), z.string()]).nullable().transform((v) => (v === null ? null : Number(v)))

export const offlineOpSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(OFFLINE_KINDS),
  status: z.enum(['applied', 'review', 'rejected']),
  issues: z.array(z.object({ code: z.string() }).passthrough()),
  error: z.string().nullable(),
  occurred_at: z.string(),
  received_at: z.string(),
  invoice_code: z.string().nullable(),
  sale_id: z.string().nullable(),
  result_id: z.string().nullable(),
  device_name: z.string().nullable(),
  seller_id: z.string(),
  seller_name: z.string().nullable(),
  synced_by_name: z.string().nullable(),
  reviewed_at: z.string().nullable(),
  reviewed_by_name: z.string().nullable(),
  review_note: z.string().nullable(),
  amount: num,
  method: z.string().nullable(),
  movement_type: z.string().nullable(),
  customer_id: z.string().nullable(),
  customer_name: z.string().nullable(),
  register_name: z.string().nullable(),
  notes: z.string().nullable(),
})
export type OfflineOpRow = z.infer<typeof offlineOpSchema>

const listSchema = z.object({ total: z.coerce.number(), pending: z.coerce.number(), rows: z.array(offlineOpSchema) })
export type OfflineOpList = z.infer<typeof listSchema>

export interface ReviewFilters { state: ReviewState; kind: OfflineKind | ''; page: number; pageSize: number }

export async function fetchOfflineOps(storeId: string, f: ReviewFilters): Promise<OfflineOpList> {
  if (offlineStoreId()) throw needsInternet('revisar lo hecho sin internet')
  const { data, error } = await getSupabase().rpc('list_offline_ops', {
    p_store_id: storeId, p_state: f.state, p_kind: f.kind || undefined, p_limit: f.pageSize, p_offset: f.page * f.pageSize,
  })
  if (error) throw error
  return listSchema.parse(data)
}

/** Cuántas quedan por revisar (aviso del menú). */
export async function fetchOfflineReviewCount(storeId: string): Promise<number> {
  if (offlineStoreId()) return 0
  const { data, error } = await getSupabase().rpc('offline_review_count', { p_store_id: storeId })
  if (error) throw error
  return Number(data ?? 0)
}

export async function reviewOfflineOp(storeId: string, opId: string, note: string): Promise<{ already: boolean }> {
  if (offlineStoreId()) throw needsInternet('marcar como revisado')
  const { data, error } = await getSupabase().rpc('review_offline_op', { p_store_id: storeId, p_op_id: opId, p_note: note.trim() })
  if (error) throw error
  return z.object({ already: z.boolean() }).parse(data)
}

export const KIND_LABEL: Record<OfflineKind, string> = {
  sale: 'Venta', payment: 'Abono', cash_open: 'Apertura de caja', cash_close: 'Cierre de caja', cash_movement: 'Movimiento de caja',
}

const METHOD: Record<string, string> = { cash: 'efectivo', card: 'tarjeta', transfer: 'transferencia' }

/** Título corto de la operación. */
export function opTitle(r: OfflineOpRow): string {
  if (r.kind === 'cash_movement') return r.movement_type === 'expense' ? 'Dinero sacado de caja' : 'Dinero metido a caja'
  const base = KIND_LABEL[r.kind]
  if (r.kind === 'payment' && r.method) return `${base} en ${METHOD[r.method] ?? r.method}`
  return base
}

/** Qué hacer con algo rechazado (no quedó en la nube). Para «Revisar» bastan los motivos. */
export function rejectedAdvice(r: OfflineOpRow): string | null {
  if (r.status !== 'rejected') return null
  switch (r.kind) {
    case 'sale': return 'La venta no quedó registrada en la nube. Si el cliente se llevó la mercadería, regístrela de nuevo y revise la existencia.'
    case 'payment': return 'El abono no quedó registrado. Si el cliente pagó, regístrelo en su ficha (con internet) y entréguele el nuevo recibo.'
    case 'cash_open': return 'La apertura no quedó registrada. Revise con quién vendió en qué caja quedó su efectivo.'
    case 'cash_close': return 'El cierre no quedó registrado. Cierre la caja desde «Caja» con el conteo real.'
    case 'cash_movement': return 'El movimiento no quedó registrado. Si el dinero sí entró o salió, regístrelo en «Caja».'
  }
}

import { z } from 'zod'
import { getSupabase } from '@/lib/supabase'
import { AppError, unwrap } from '@/lib/errors'
import { dayStartIso, nextDay } from '@/features/catalog/catalog.service'
import { offlineSelling } from '@/desktop/offlineContext'
import { offlineCashMovement } from '@/desktop/offlineCash'

const num = z.coerce.number()
const nnum = z.coerce.number().nullable()
export const sessionDetailSchema = z.object({
  session_id: z.string(),
  store_id: z.string(),
  register_id: z.string(),
  register_name: z.string(),
  opened_by: z.string(),
  opened_by_name: z.string().nullable(),
  opened_at: z.string(),
  status: z.enum(['open', 'closed']),
  opening_amount: num,
  cash_sales: num,
  cash_payments: num,
  income: num,
  expense: num,
  refunds: num,
  /** Lo anulado en esta caja (ya restado de ventas/abonos). */
  voided_same: num.optional().default(0),
  expected_amount: num,
  sales_count: num,
  card_total: num,
  transfer_total: num,
  credit_total: num,
  closed_at: z.string().nullable(),
  closed_by_name: z.string().nullable(),
  counted_amount: nnum,
  difference: nnum,
  closing_expected: nnum,
  notes: z.string().nullable(),
  close_notes: z.string().nullable(),
})
export type SessionDetail = z.infer<typeof sessionDetailSchema>

export async function fetchSession(id: string): Promise<SessionDetail> {
  const { data, error } = await getSupabase().rpc('get_cash_session', { p_session_id: id })
  if (error) throw error
  const parsed = sessionDetailSchema.safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta de caja con formato inesperado.')
  return parsed.data
}

export async function fetchMovements(sessionId: string) {
  const rows = unwrap(await getSupabase().from('cash_movements')
    .select('id, movement_type, amount, description, reference_type, reference_id, created_by, created_at, from_profit, reverses_id')
    .eq('session_id', sessionId).order('id'))
  // Retiros ya devueltos a la caja (la devolución puede estar en otra caja).
  const outIds = rows.filter((r) => r.movement_type === 'expense').map((r) => r.id)
  const returned = new Set(outIds.length
    ? unwrap(await getSupabase().from('cash_movements').select('reverses_id').in('reverses_id', outIds)).map((r) => r.reverses_id)
    : [])
  const ids = [...new Set(rows.map((r) => r.created_by).filter((x): x is string => !!x))]
  const users = ids.length ? unwrap(await getSupabase().from('profiles').select('id, full_name, email').in('id', ids)) : []
  const name = new Map(users.map((u) => [u.id, u.full_name || u.email || '']))
  return rows.map((r) => ({ ...r, amount: Number(r.amount), returned: returned.has(r.id), user_name: r.created_by ? name.get(r.created_by) ?? '' : '' }))
}
export type CashMovement = Awaited<ReturnType<typeof fetchMovements>>[number]

export interface SessionFilters { status: 'all' | 'open' | 'closed'; registerId: string; from: string; to: string; page: number; pageSize: number }

export async function fetchSessions(storeId: string, f: SessionFilters, timeZone: string) {
  let q = getSupabase().from('cash_sessions')
    .select('id, register_id, status, opened_by, opened_at, opening_amount, closed_by, closed_at, expected_amount, counted_amount, difference', { count: 'exact' })
    .eq('store_id', storeId)
  if (f.status !== 'all') q = q.eq('status', f.status)
  if (f.registerId) q = q.eq('register_id', f.registerId)
  if (f.from) q = q.gte('opened_at', dayStartIso(f.from, timeZone))
  if (f.to) q = q.lt('opened_at', dayStartIso(nextDay(f.to), timeZone))
  const res = await q.order('opened_at', { ascending: false }).range(f.page * f.pageSize, f.page * f.pageSize + f.pageSize - 1)
  const rows = unwrap(res)
  const userIds = [...new Set(rows.flatMap((r) => [r.opened_by, r.closed_by]).filter((x): x is string => !!x))]
  const [users, regs] = await Promise.all([
    userIds.length ? getSupabase().from('profiles').select('id, full_name, email').in('id', userIds) : Promise.resolve({ data: [], error: null }),
    getSupabase().from('cash_registers').select('id, name').eq('store_id', storeId),
  ])
  const uname = new Map(unwrap(users).map((u) => [u.id, u.full_name || u.email || '']))
  const rname = new Map(unwrap(regs).map((r) => [r.id, r.name]))
  return {
    total: res.count ?? 0,
    rows: rows.map((r) => ({
      ...r,
      register_name: rname.get(r.register_id) ?? '',
      opened_by_name: uname.get(r.opened_by) ?? '',
      closed_by_name: r.closed_by ? uname.get(r.closed_by) ?? '' : null,
    })),
  }
}

/** fromProfit (solo al sacar): true = se resta de la ganancia; false = sale de lo vendido, la ganancia no cambia. */
export async function registerCashMovement(storeId: string, type: 'income' | 'expense', amount: number, description: string, clientOpId: string, fromProfit = true) {
  if (offlineSelling(storeId)) return offlineCashMovement(storeId, type, amount, description, clientOpId)
  const { error } = await getSupabase().rpc('register_cash_movement', {
    p_store_id: storeId, p_type: type, p_amount: amount, p_description: description, p_client_op_id: clientOpId, p_from_profit: type !== 'expense' || fromProfit,
  })
  if (error) throw error
}

/** Devuelve a la caja un retiro hecho por error (solo el administrador; una vez). */
export async function returnWithdrawal(storeId: string, movementId: number, reason: string) {
  if (offlineSelling(storeId)) throw new AppError('Para devolver dinero a la caja necesita internet.')
  const { error } = await getSupabase().rpc('return_cash_withdrawal', { p_store_id: storeId, p_movement_id: movementId, p_reason: reason })
  if (error) throw error
}

/** Se puede devolver: dinero sacado a mano o adelanto a un empleado (no compras ni pagos). */
export const isReturnable = (m: { movement_type: string; reference_type: string | null }) =>
  m.movement_type === 'expense' && (m.reference_type === null || m.reference_type === 'employee_charge')

export async function fetchAllRegisters(storeId: string) {
  return unwrap(await getSupabase().from('cash_registers').select('id, name, active').eq('store_id', storeId).order('name'))
}

export async function saveRegister(storeId: string, id: string | null, name: string, active: boolean) {
  const supa = getSupabase()
  if (id) {
    const r = unwrap(await supa.from('cash_registers').update({ name: name.trim(), active }).eq('id', id).select('id').maybeSingle())
    if (!r) throw new AppError('No tiene permiso para modificar cajas.')
    return
  }
  unwrap(await supa.from('cash_registers').insert({ store_id: storeId, name: name.trim() }).select('id').single())
}

export const MOVEMENT_LABEL: Record<string, string> = {
  sale: 'Venta en efectivo', customer_payment: 'Abono de cliente', income: 'Dinero metido', expense: 'Dinero sacado', sale_void: 'Anulación de venta', payment_void: 'Anulación de abono',
}

// ---------------------------------------------------------------------
// Autorizar a un empleado para abrir la caja un día (solo el administrador)
// ---------------------------------------------------------------------
const permitsOverviewSchema = z.object({
  today: z.string(),
  permits: z.array(z.object({
    id: z.string(), user_id: z.string(), user_name: z.string().nullable(), work_date: z.string(),
    opening_amount: z.coerce.number().nullable(), used: z.boolean(),
  })),
  members: z.array(z.object({ member_id: z.string(), user_id: z.string(), name: z.string().nullable(), cash_register_id: z.string().nullable() })),
})
export type PermitsOverview = z.infer<typeof permitsOverviewSchema>
export const permitsKey = (storeId: string) => ['cash-open-permits', storeId] as const

export async function fetchPermitsOverview(storeId: string): Promise<PermitsOverview> {
  const { data, error } = await getSupabase().rpc('cash_open_permits_overview', { p_store_id: storeId })
  if (error) throw error
  const parsed = permitsOverviewSchema.safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta con formato inesperado.')
  return parsed.data
}

export async function permitCashOpen(storeId: string, userId: string, date: string, amount: number | null): Promise<void> {
  const { error } = await getSupabase().rpc('permit_cash_open', { p_store_id: storeId, p_user_id: userId, p_date: date, p_opening_amount: amount ?? undefined })
  if (error) throw error
}

export async function revokeCashPermit(storeId: string, permitId: string): Promise<void> {
  const { error } = await getSupabase().rpc('revoke_cash_open_permit', { p_store_id: storeId, p_permit_id: permitId })
  if (error) throw error
}

/** Con varias cajas: en cuál trabaja cada usuario (vacío = en la única abierta). */
export async function setMemberRegister(storeId: string, memberId: string, registerId: string | null): Promise<void> {
  const { error } = await getSupabase().rpc('set_member_register', { p_store_id: storeId, p_member_id: memberId, p_register_id: registerId as string })
  if (error) throw error
}

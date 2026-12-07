import { z } from 'zod'
import { getSupabase } from '@/lib/supabase'
import { AppError, unwrap } from '@/lib/errors'
import { dayStartIso, nextDay } from '@/features/catalog/catalog.service'
import { offlineBankChoices, offlineSelling } from '@/desktop/offlinePos'

export type BankMethod = 'card' | 'transfer'
export const banksKey = (storeId: string) => ['banks', storeId] as const

/** Cuentas activas para elegir dónde entra un cobro (visible también para vendedores). */
export interface BankAccountOption { id: string; name: string; bank_name: string; accepts_card: boolean; accepts_transfer: boolean }
export interface BankChoices { accounts: BankAccountOption[]; defaultCard: string | null; defaultTransfer: string | null }

export async function fetchBankChoices(storeId: string): Promise<BankChoices> {
  if (offlineSelling(storeId)) return offlineBankChoices(storeId)
  const supa = getSupabase()
  const [acc, set] = await Promise.all([
    supa.from('bank_accounts').select('id, name, bank_name, accepts_card, accepts_transfer').eq('store_id', storeId).eq('active', true).order('name'),
    supa.from('business_settings').select('default_card_account_id, default_transfer_account_id').eq('store_id', storeId).maybeSingle(),
  ])
  const s = unwrap(set)
  return { accounts: unwrap(acc), defaultCard: s?.default_card_account_id ?? null, defaultTransfer: s?.default_transfer_account_id ?? null }
}

/** Cuentas que aceptan el medio y la que se propone de entrada (predeterminada o la única). */
export function accountsFor(c: BankChoices | undefined, method: BankMethod) {
  const list = (c?.accounts ?? []).filter((a) => (method === 'card' ? a.accepts_card : a.accepts_transfer))
  const def = method === 'card' ? c?.defaultCard : c?.defaultTransfer
  const preset = list.find((a) => a.id === def)?.id ?? (list.length === 1 ? list[0]!.id : '')
  return { list, preset }
}

export function accountsAny(c: BankChoices | undefined) {
  const list = c?.accounts ?? []
  return { list, preset: list.length === 1 ? list[0]!.id : '' }
}

const num = z.coerce.number()
const summarySchema = z.array(z.object({
  id: z.string(), name: z.string(), bank_name: z.string(), account_number: z.string().nullable(),
  accepts_card: z.boolean(), accepts_transfer: z.boolean(), active: z.boolean(),
  opening_balance: num, balance: num, month_in: num, month_out: num,
  is_default_card: z.boolean(), is_default_transfer: z.boolean(),
}))
export type BankAccountSummary = z.infer<typeof summarySchema>[number]

export async function fetchBankSummary(storeId: string): Promise<BankAccountSummary[]> {
  const { data, error } = await getSupabase().rpc('bank_accounts_summary', { p_store_id: storeId })
  if (error) throw error
  const parsed = summarySchema.safeParse(data)
  if (!parsed.success) throw new AppError('Respuesta de bancos con formato inesperado.')
  return parsed.data
}

export interface MovementFilters { accountId: string; type: string; from: string; to: string; page: number; pageSize: number }

export async function fetchBankMovements(storeId: string, f: MovementFilters, timeZone: string) {
  let q = getSupabase().from('bank_movements')
    .select('id, account_id, movement_type, amount, description, reference_type, reference_id, created_by, created_at', { count: 'exact' })
    .eq('store_id', storeId)
  if (f.accountId) q = q.eq('account_id', f.accountId)
  if (f.type) q = q.eq('movement_type', f.type)
  if (f.from) q = q.gte('created_at', dayStartIso(f.from, timeZone))
  if (f.to) q = q.lt('created_at', dayStartIso(nextDay(f.to), timeZone))
  const res = await q.order('id', { ascending: false }).range(f.page * f.pageSize, f.page * f.pageSize + f.pageSize - 1)
  const rows = unwrap(res)
  const ids = [...new Set(rows.map((r) => r.created_by).filter((x): x is string => !!x))]
  const users = ids.length ? unwrap(await getSupabase().from('profiles').select('id, full_name, email').in('id', ids)) : []
  const name = new Map(users.map((u) => [u.id, u.full_name || u.email || '']))
  return {
    total: res.count ?? 0,
    rows: rows.map((r) => ({ ...r, amount: Number(r.amount), user_name: r.created_by ? name.get(r.created_by) ?? '' : '' })),
  }
}
export type BankMovement = Awaited<ReturnType<typeof fetchBankMovements>>['rows'][number]

export interface AccountInput { name: string; bank_name: string; account_number: string; opening_balance: number; accepts_card: boolean; accepts_transfer: boolean; active: boolean }

export async function saveBankAccount(storeId: string, id: string | null, a: AccountInput) {
  const supa = getSupabase()
  const base = {
    name: a.name.trim(), bank_name: a.bank_name.trim(), account_number: a.account_number.trim() || null,
    accepts_card: a.accepts_card, accepts_transfer: a.accepts_transfer,
  }
  if (id) {
    const r = unwrap(await supa.from('bank_accounts').update({ ...base, active: a.active }).eq('id', id).select('id').maybeSingle())
    if (!r) throw new AppError('No tiene permiso para modificar cuentas bancarias.')
    return
  }
  unwrap(await supa.from('bank_accounts').insert({ store_id: storeId, ...base, opening_balance: a.opening_balance }).select('id').single())
}

export type ManualType = 'deposit' | 'interest' | 'withdrawal' | 'fee'
export async function registerBankMovement(storeId: string, accountId: string, type: ManualType, amount: number, description: string, clientOpId: string) {
  const { error } = await getSupabase().rpc('register_bank_movement', {
    p_store_id: storeId, p_account_id: accountId, p_type: type, p_amount: amount, p_description: description, p_client_op_id: clientOpId,
  })
  if (error) throw error
}

export async function depositCashToBank(storeId: string, accountId: string, amount: number, description: string, clientOpId: string) {
  const { error } = await getSupabase().rpc('deposit_cash_to_bank', {
    p_store_id: storeId, p_account_id: accountId, p_amount: amount, p_description: description, p_client_op_id: clientOpId,
  })
  if (error) throw error
}

export async function saveDefaultAccounts(storeId: string, card: string | null, transfer: string | null) {
  const { data, error } = await getSupabase().from('business_settings')
    .update({ default_card_account_id: card, default_transfer_account_id: transfer }).eq('store_id', storeId).select('store_id')
  if (error) throw error
  if (!data?.length) throw new AppError('No tiene permiso para modificar la configuración.')
}

export const BANK_MOVEMENT_LABEL: Record<string, string> = {
  sale: 'Venta', customer_payment: 'Abono de cliente', deposit: 'Depósito', cash_deposit: 'Depósito desde caja',
  interest: 'Intereses', withdrawal: 'Retiro', fee: 'Comisión o cargo', sale_void: 'Anulación de venta', payment_void: 'Anulación de abono',
}

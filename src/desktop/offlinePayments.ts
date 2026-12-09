/**
 * Fase 5 — Clientes y abonos sin internet.
 *
 * La cartera (saldos, facturas pendientes, vencidos) se arma con la copia
 * descargada más lo hecho en esta computadora que la nube todavía no tiene:
 * ventas al crédito (suman) y abonos (restan, aplicados primero a las facturas
 * que vencen antes, igual que la nube). Un abono sin internet lleva el recibo
 * de la serie del equipo (F1-R000001) y se envía solo al volver el internet.
 */
import { AppError } from '@/lib/errors'
import { round2 } from '@/features/pos/cart'
import { allocateFifo } from '@/features/customers/allocation'
import type { Customer, CustomerFilters, PaymentFilters, PaymentInput, PaymentResult } from '@/features/customers/customers.service'
import { requireActor, requireSeries, requireSnapshot } from './offlineContext'
import { offlineCustomers } from './offlinePos'
import { localCash } from './offlineCash'
import { enqueueOp, formatReceipt, getQueuedOp, listQueue, notInSnapshot, type QueuedOp, type QueuedPayment } from './offlineQueue'
import type { OfflineSnapshot } from './offlineData'

export interface LocalReceivable {
  id: string
  customer_id: string
  sale_id: string | null
  invoice_code: string
  original_amount: number
  paid_amount: number
  balance: number
  due_date: string | null
  created_at: string
}

const byDue = (a: LocalReceivable, b: LocalReceivable) =>
  (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999') || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)

/** Facturas pendientes por cliente: descarga + ventas al crédito y abonos hechos aquí. Pura (para pruebas). */
export function receivablesWithLocal(s: OfflineSnapshot, ops: QueuedOp[]): Map<string, LocalReceivable[]> {
  const map = new Map<string, LocalReceivable[]>()
  const push = (r: LocalReceivable) => { const l = map.get(r.customer_id) ?? []; l.push(r); map.set(r.customer_id, l) }
  for (const r of s.receivables) {
    const original = Number(r.original_amount)
    const balance = Number(r.balance)
    push({ id: r.id, customer_id: r.customer_id, sale_id: r.sale_id, invoice_code: r.invoice_code, original_amount: original,
      paid_amount: round2(original - balance), balance, due_date: r.due_date, created_at: r.created_at })
  }
  for (const o of notInSnapshot(ops, s.generated_at)) {
    if (o.kind === 'venta' && o.receipt.customer_id && o.receipt.credit > 0) {
      push({ id: `local-${o.id}`, customer_id: o.receipt.customer_id, sale_id: null, invoice_code: o.invoice, original_amount: o.receipt.credit,
        paid_amount: 0, balance: o.receipt.credit, due_date: o.receipt.due_date, created_at: o.createdAt })
    } else if (o.kind === 'abono') {
      const list = (map.get(o.data.customer_id) ?? []).sort(byDue)
      const alloc = allocateFifo(list.map((r) => ({ id: r.id, balance: r.balance })), round2(o.receipt.balance_before - o.receipt.balance_after))
      for (const r of list) {
        const a = alloc.get(r.id) ?? 0
        r.balance = round2(r.balance - a)
        r.paid_amount = round2(r.paid_amount + a)
      }
    }
  }
  for (const [k, l] of map) map.set(k, l.filter((r) => r.balance > 0).sort(byDue))
  return map
}

async function receivables(storeId: string) {
  const s = requireSnapshot(storeId)
  return receivablesWithLocal(s, await listQueue(storeId))
}

export async function offlineReceivables(storeId: string, customerId: string): Promise<LocalReceivable[]> {
  return (await receivables(storeId)).get(customerId) ?? []
}

function today(tz: string) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
}

/** Clientes con su saldo, facturas y vencidos (mismo formato que la lista en línea). */
async function customersWithDebt(storeId: string): Promise<Customer[]> {
  const s = requireSnapshot(storeId)
  const [list, recs] = await Promise.all([offlineCustomers(storeId, '', Number.MAX_SAFE_INTEGER), receivables(storeId)])
  const t = today(s.store.timezone)
  return list.map((c) => {
    const open = recs.get(c.id) ?? []
    const overdue = open.filter((r) => r.due_date && r.due_date < t)
    const oldest = open.map((r) => r.due_date).filter((d): d is string => !!d).sort()[0] ?? null
    return {
      id: c.id, store_id: storeId, full_name: c.full_name, phone: c.phone, address: null, id_number: c.id_number,
      credit_limit: c.credit_limit, credit_days: c.credit_days, credit_blocked: c.credit_blocked, active: true, notes: null, created_at: '',
      balance: c.balance, available_credit: Math.max(round2(c.credit_limit - c.balance), 0), open_invoices: open.length,
      overdue_amount: round2(overdue.reduce((a, r) => a + r.balance, 0)), oldest_due_date: oldest, is_overdue: overdue.length > 0,
    }
  })
}

export async function offlineCustomerList(storeId: string, f: CustomerFilters): Promise<{ total: number; rows: Customer[] }> {
  if (f.status === 'inactive') return { total: 0, rows: [] } // la copia solo trae clientes activos
  const all = await customersWithDebt(storeId)
  const q = f.search.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
  const match = (c: Customer) => !q || [c.full_name, c.phone ?? '', c.id_number ?? ''].some((v) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(q))
  let rows = all.filter(match)
  if (f.debt === 'with_balance') rows = rows.filter((c) => c.balance > 0)
  if (f.debt === 'overdue') rows = rows.filter((c) => c.is_overdue)
  if (f.debt === 'blocked') rows = rows.filter((c) => c.credit_blocked)
  rows = f.debt === 'all' ? rows : rows.sort((a, b) => b.overdue_amount - a.overdue_amount || b.balance - a.balance)
  return { total: rows.length, rows: rows.slice(f.page * f.pageSize, f.page * f.pageSize + f.pageSize) }
}

export async function offlinePortfolio(storeId: string) {
  const rows = (await customersWithDebt(storeId)).filter((c) => c.balance > 0)
  return {
    customers: rows.length,
    total: round2(rows.reduce((a, r) => a + r.balance, 0)),
    overdue: round2(rows.reduce((a, r) => a + r.overdue_amount, 0)),
  }
}

export async function offlineCustomerDetail(storeId: string, id: string): Promise<Customer> {
  const c = (await customersWithDebt(storeId)).find((x) => x.id === id)
  if (!c) throw new AppError('Cliente no encontrado en los datos de esta computadora.')
  return c
}

/** Abonos hechos en esta computadora (mismo formato que la lista en línea, con su recibo del equipo). */
export async function offlinePayments(storeId: string, f: PaymentFilters) {
  const rows = (await listQueue(storeId))
    .filter((o): o is QueuedPayment => o.kind === 'abono' && (!f.customerId || o.data.customer_id === f.customerId))
    .reverse()
    .map((o) => ({
      id: `local-${o.id}`, payment_number: 0, code: o.invoice as string | undefined, offline_code: o.invoice as string | null, customer_id: o.data.customer_id, amount: o.data.amount, method: o.data.method,
      reference: (o.data.reference || null) as string | null, notes: (o.data.notes || null) as string | null, balance_before: o.receipt.balance_before, balance_after: o.receipt.balance_after,
      status: 'applied' as string, created_by: o.data.seller_id, created_at: o.createdAt, voided_by: null as string | null, voided_at: null as string | null, void_reason: null as string | null,
      bank_account_id: o.data.bank_account_id as string | null, replaces_payment_id: null as string | null,
      customer_name: o.receipt.customer_name, local: true, replaced: false,
    }))
  return { total: rows.length, rows: rows.slice(f.page * f.pageSize, f.page * f.pageSize + f.pageSize) }
}

/** Registra el abono en esta computadora con el siguiente recibo de la serie del equipo. */
export async function createOfflinePayment(storeId: string, p: PaymentInput): Promise<PaymentResult> {
  const existing = await getQueuedOp(p.clientOpId)
  if (existing?.kind === 'abono') {
    return { payment_id: `local-${existing.id}`, payment_number: 0, code: existing.invoice, balance_after: existing.receipt.balance_after, existing: true }
  }
  const s = requireSnapshot(storeId)
  const series = requireSeries(s)
  const actor = requireActor()
  if (p.allocations && p.allocations.length > 0) throw new AppError('Sin internet el abono se aplica a las facturas que vencen antes. Quite «Elegir facturas».')
  if (!(p.amount > 0) || round2(p.amount) !== p.amount) throw new AppError('Monto del abono no válido.')
  const customer = await offlineCustomerDetail(storeId, p.customerId)
  if (customer.balance <= 0) throw new AppError('El cliente no tiene saldo pendiente.')
  if (p.amount > customer.balance) throw new AppError(`El abono no puede superar el saldo (${customer.balance.toFixed(2)}).`)
  if (p.method !== 'cash' && !p.bankAccountId) throw new AppError('Elija la cuenta bancaria donde entra el pago.')
  const cash = await localCash(storeId)
  if (p.method === 'cash' && !cash) throw Object.assign(new AppError('Abra su caja para recibir abonos en efectivo.'), { hint: 'CASH_SESSION_REQUIRED' })
  const recs = await offlineReceivables(storeId, p.customerId)
  const alloc = allocateFifo(recs.map((r) => ({ id: r.id, balance: r.balance })), p.amount)
  const at = new Date().toISOString()
  const after = round2(customer.balance - p.amount)

  const op = await enqueueOp(storeId, { key: `${series}-R`, serverLast: Number(s.device.last_receipt ?? 0), format: (n) => formatReceipt(series, n) }, (code) => ({
    kind: 'abono' as const,
    data: {
      op_id: p.clientOpId, seller_id: actor.userId, occurred_at: at, receipt_code: code, customer_id: p.customerId, amount: p.amount,
      method: p.method, reference: p.method === 'cash' ? '' : p.reference.trim(), notes: p.notes.trim(),
      bank_account_id: p.method === 'cash' ? null : p.bankAccountId, cash_session_id: cash?.session_id ?? null,
    },
    receipt: {
      code, created_at: at, seller_name: actor.name, customer_id: customer.id, customer_name: customer.full_name, id_number: customer.id_number,
      method: p.method, reference: p.method === 'cash' ? '' : p.reference.trim(), amount: p.amount, balance_before: customer.balance, balance_after: after,
      allocations: recs.filter((r) => alloc.has(r.id)).map((r) => ({ receivable_id: r.id, invoice_code: r.invoice_code, amount: alloc.get(r.id) as number })),
      notes: p.notes.trim(),
    },
  }))
  return { payment_id: `local-${op.id}`, payment_number: 0, code: op.invoice, balance_after: after, existing: false }
}

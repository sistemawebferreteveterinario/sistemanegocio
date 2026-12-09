import { z } from 'zod'
import { getSupabase } from '@/lib/supabase'
import { AppError } from '@/lib/errors'
import { needsInternet, offlineStoreId } from '@/desktop/offlineContext'

const num = z.coerce.number()
const employeeSchema = z.object({
  id: z.string(),
  user_id: z.string().nullable().optional().default(null),
  user_name: z.string().nullable().optional().default(null),
  full_name: z.string(),
  phone: z.string().nullable(),
  pay_period: z.enum(['day', 'week', 'month']),
  pay_amount: num,
  active: z.boolean(),
  pending_days: num,
  pending_products: num,
  pending_cash: num,
  came_today: z.boolean(),
  attendance: z.array(z.object({ date: z.string(), paid: z.boolean() })),
  charges: z.array(z.object({
    id: z.string(), kind: z.enum(['product', 'cash']), amount: num, description: z.string(), at: z.string(),
    sale_id: z.string().nullable(), invoice_code: z.string().nullable(), sale_voided: z.boolean(),
  })),
  payments: z.array(z.object({ id: z.string(), at: z.string(), days: num, gross: num, products: num, cash: num, net: num })),
})
const overviewSchema = z.object({ today: z.string(), employees: z.array(employeeSchema),
  users: z.array(z.object({ user_id: z.string(), name: z.string().nullable() })).optional().default([]) })
export type Employee = z.infer<typeof employeeSchema>
export type EmployeesOverview = z.infer<typeof overviewSchema>

export const employeesKey = (storeId: string) => ['employees', storeId] as const

type Rpc = (f: string, a: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>
async function call(fn: string, args: Record<string, unknown>): Promise<unknown> {
  if (offlineStoreId()) throw needsInternet('manejar empleados')
  const { data, error } = await (getSupabase().rpc as unknown as Rpc)(fn, args)
  if (error) throw error
  return data
}

export async function fetchEmployeesOverview(storeId: string): Promise<EmployeesOverview> {
  const parsed = overviewSchema.safeParse(await call('employees_overview', { p_store_id: storeId }))
  if (!parsed.success) throw new AppError('Respuesta de empleados con formato inesperado.')
  return parsed.data
}

export interface EmployeeInput { full_name: string; phone: string; pay_period: 'day' | 'week' | 'month'; pay_amount: number; active: boolean; user_id: string | null }
export const saveEmployee = (storeId: string, id: string | null, e: EmployeeInput) =>
  call('save_employee', { p_store_id: storeId, p_id: id, p_full_name: e.full_name.trim(), p_phone: e.phone.trim() || null, p_pay_period: e.pay_period, p_pay_amount: e.pay_amount, p_active: e.active, p_user_id: e.user_id })

export const setAttendance = (storeId: string, employeeId: string, date: string, present: boolean) =>
  call('set_employee_attendance', { p_store_id: storeId, p_employee_id: employeeId, p_date: date, p_present: present })

export const takeProduct = (storeId: string, employeeId: string, opId: string, items: Array<{ product_unit_id: string; quantity: number }>) =>
  call('employee_take_product', { p_store_id: storeId, p_employee_id: employeeId, p_client_op_id: opId, p_items: items })

export const takeCash = (storeId: string, employeeId: string, opId: string, amount: number, description: string) =>
  call('employee_take_cash', { p_store_id: storeId, p_employee_id: employeeId, p_client_op_id: opId, p_amount: amount, p_description: description.trim() || null })

export const voidCash = (storeId: string, chargeId: string) => call('employee_void_cash', { p_store_id: storeId, p_charge_id: chargeId })

export const payEmployee = (storeId: string, employeeId: string, opId: string, gross: number, notes: string) =>
  call('pay_employee', { p_store_id: storeId, p_employee_id: employeeId, p_client_op_id: opId, p_gross: gross, p_notes: notes.trim() || null })

// ---------------------------------------------------------------- El empleado se anota solo
const myChargesSchema = z.object({
  employee: z.object({ id: z.string(), full_name: z.string(), active: z.boolean() }).nullable(),
  charges: z.array(z.object({
    id: z.string(), kind: z.enum(['product', 'cash']), amount: num, description: z.string(), at: z.string(),
    invoice_code: z.string().nullable(), sale_voided: z.boolean(),
  })),
})
export type MyCharges = z.infer<typeof myChargesSchema>
export const myChargesKey = (storeId: string) => ['my-employee-charges', storeId] as const

export async function fetchMyCharges(storeId: string): Promise<MyCharges> {
  const parsed = myChargesSchema.safeParse(await call('my_employee_charges', { p_store_id: storeId }))
  if (!parsed.success) throw new AppError('Respuesta con formato inesperado.')
  return parsed.data
}

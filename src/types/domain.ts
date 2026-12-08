import { z } from 'zod'

/** Contexto devuelto por la RPC get_my_context(). Se valida en tiempo de ejecución. */
export const storeContextSchema = z.object({
  store_id: z.string().uuid(),
  store_name: z.string(),
  currency_symbol: z.string(),
  currency_code: z.string(),
  timezone: z.string(),
  logo_path: z.string().nullable(),
  member_id: z.string().uuid(),
  role_id: z.string().uuid(),
  role_code: z.string(),
  role_name: z.string(),
  session_idle_minutes: z.number().int(),
  /** 'pin': entra solo con código desde un equipo autorizado. */
  login_kind: z.enum(['email', 'pin']).default('email'),
  is_owner: z.boolean().default(false),
  has_pin: z.boolean().default(false),
  permissions: z.array(z.string()),
})

export const myContextSchema = z.object({
  user_id: z.string().uuid().nullable(),
  profile: z
    .object({
      id: z.string().uuid(),
      email: z.string().nullable(),
      full_name: z.string(),
      phone: z.string().nullable(),
      avatar_path: z.string().nullable(),
    })
    .nullable(),
  stores: z.array(storeContextSchema),
})

export type StoreContext = z.infer<typeof storeContextSchema>
export type MyContext = z.infer<typeof myContextSchema>

export const dashboardSummarySchema = z.object({
  scope: z.enum(['store', 'own']),
  financials_visible: z.boolean(),
  sales_today_total: z.coerce.number(),
  sales_today_count: z.coerce.number(),
  // Contado y crédito por separado (los abonos suman a lo cobrado).
  sales_today_cash: z.coerce.number().default(0),
  sales_today_credit: z.coerce.number().default(0),
  payments_today: z.coerce.number().default(0),
  // Día consultado (por defecto hoy) y cuántas ventas/abonos hubo.
  date: z.string().optional(),
  is_today: z.boolean().default(true),
  sales_today_cash_count: z.coerce.number().optional(),
  sales_today_credit_count: z.coerce.number().optional(),
  payments_today_count: z.coerce.number().optional(),
  sales_month_cash: z.coerce.number().nullable().optional(),
  sales_month_credit: z.coerce.number().nullable().optional(),
  payments_month: z.coerce.number().nullable().optional(),
  sales_month_total: z.coerce.number().nullable(),
  profit_month_estimate: z.coerce.number().nullable(),
  profit_today: z.coerce.number().nullable().optional(),
  purchases_month_total: z.coerce.number().nullable(),
  receivables_total: z.coerce.number().nullable(),
  customers_count: z.coerce.number(),
  products_count: z.coerce.number(),
  low_stock_count: z.coerce.number(),
})
export type DashboardSummary = z.infer<typeof dashboardSummarySchema>

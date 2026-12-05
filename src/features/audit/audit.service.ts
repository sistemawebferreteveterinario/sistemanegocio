import { z } from 'zod'
import { getSupabase } from '@/lib/supabase'

export const auditRowSchema = z.object({
  id: z.coerce.number(),
  created_at: z.string(),
  user_id: z.string().nullable(),
  user_name: z.string().nullable(),
  action: z.string(),
  entity: z.string(),
  entity_id: z.string().nullable(),
  reason: z.string().nullable(),
  details: z.record(z.string(), z.unknown()),
})
export type AuditRow = z.infer<typeof auditRowSchema>
const pageSchema = z.object({
  total: z.coerce.number(),
  rows: z.array(auditRowSchema),
  users: z.array(z.object({ id: z.string(), name: z.string().nullable() })),
})
export type AuditPage = z.infer<typeof pageSchema>

export interface AuditFilters { from: string; to: string; userId: string; entity: string; search: string; page: number; pageSize: number }

export async function fetchAuditLog(storeId: string, f: AuditFilters): Promise<AuditPage> {
  const { data, error } = await getSupabase().rpc('get_audit_log', {
    p_store_id: storeId, p_from: f.from, p_to: f.to,
    p_user_id: f.userId || undefined, p_entity: f.entity || undefined, p_search: f.search.trim() || undefined,
    p_limit: f.pageSize, p_offset: f.page * f.pageSize,
  })
  if (error) throw error
  return pageSchema.parse(data)
}

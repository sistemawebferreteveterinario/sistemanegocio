import { z } from 'zod'

const envSchema = z.object({
  VITE_SUPABASE_URL: z.url({ message: 'VITE_SUPABASE_URL debe ser una URL válida' }),
  VITE_SUPABASE_PUBLISHABLE_KEY: z
    .string()
    .min(20, 'VITE_SUPABASE_PUBLISHABLE_KEY es obligatoria')
    .refine((k) => !k.startsWith('sb_secret_'), 'Se detectó una clave SECRETA. Use la clave publicable (anon/publishable).')
    .refine((k) => !isServiceRoleJwt(k), 'Se detectó la clave service_role. Nunca debe usarse en el frontend.'),
})

function isServiceRoleJwt(key: string): boolean {
  const parts = key.split('.')
  if (parts.length !== 3 || !parts[1]) return false
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))) as { role?: string }
    return payload.role === 'service_role'
  } catch {
    return false
  }
}

export type Env = z.infer<typeof envSchema>

export type EnvResult = { ok: true; env: Env } | { ok: false; errors: string[] }

export function readEnv(source: Record<string, unknown> = import.meta.env): EnvResult {
  const parsed = envSchema.safeParse(source)
  if (parsed.success) return { ok: true, env: parsed.data }
  return { ok: false, errors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) }
}

export const envResult = readEnv()

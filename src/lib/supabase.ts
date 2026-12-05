import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { envResult } from './env'

export type AppSupabaseClient = SupabaseClient<Database>

function build(): AppSupabaseClient | null {
  if (!envResult.ok) return null
  return createClient<Database>(envResult.env.VITE_SUPABASE_URL, envResult.env.VITE_SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: 'pkce',
    },
  })
}

const client = build()

/** Cliente Supabase tipado. Lanza si faltan variables de entorno (la app muestra antes una pantalla de configuración). */
export function getSupabase(): AppSupabaseClient {
  if (!client) throw new Error('Supabase no está configurado. Revise las variables de entorno.')
  return client
}

export const isSupabaseConfigured = client !== null

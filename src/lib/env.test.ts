import { describe, expect, it } from 'vitest'
import { readEnv } from './env'

const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '')
const jwt = (role: string) => `${b64({ alg: 'HS256' })}.${b64({ role, iss: 'supabase' })}.firma`

describe('readEnv', () => {
  it('acepta URL y clave publicable', () => {
    const r = readEnv({ VITE_SUPABASE_URL: 'https://abc.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_1234567890abcdef' })
    expect(r.ok).toBe(true)
  })
  it('acepta la clave anon (JWT legado)', () => {
    expect(readEnv({ VITE_SUPABASE_URL: 'https://abc.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: jwt('anon') }).ok).toBe(true)
  })
  it('rechaza la clave service_role', () => {
    const r = readEnv({ VITE_SUPABASE_URL: 'https://abc.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: jwt('service_role') })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.join()).toMatch(/service_role/)
  })
  it('rechaza claves secretas sb_secret_', () => {
    expect(readEnv({ VITE_SUPABASE_URL: 'https://abc.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_abcdefghijklmnopqrstu' }).ok).toBe(false)
  })
  it('informa variables faltantes', () => {
    const r = readEnv({})
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.errors.length).toBeGreaterThanOrEqual(2)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MyContext } from '@/types/domain'
import { saveContext } from './contextCache'
import {
  LOCK_AFTER, MAX_AGE_DAYS, OfflinePinError, endOfflineSession, forgetPin, getOfflineSessionRaw, heldPinFor,
  offlinePinLogin, offlineProfiles, parseOfflineSession, pruneOfflinePins, rememberPin,
} from './offlineAuth'
import { isMainWindow } from './platform'

const ANA = { member_id: '11111111-1111-4111-8111-111111111111', user_id: '22222222-2222-4222-8222-222222222222', full_name: 'Ana Torres', is_admin: false, is_owner: false }
const ctx: MyContext = { user_id: ANA.user_id, profile: { id: ANA.user_id, email: null, full_name: 'Ana Torres', phone: null, avatar_path: null }, stores: [] }

const loginErr = async (pin: string) => {
  try { await offlinePinLogin('s1', ANA.member_id, pin) } catch (e) { return e as OfflinePinError }
  throw new Error('debió fallar')
}

describe('ingreso con código sin internet (Fase 6)', () => {
  beforeEach(() => {
    vi.stubGlobal('__TAURI_INTERNALS__', {})
    localStorage.clear()
    saveContext(ANA.user_id, ctx)
  })
  afterEach(() => {
    endOfflineSession()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('guarda un verificador, nunca el código', async () => {
    await rememberPin('s1', ANA, '4826')
    const raw = localStorage.getItem('pos.offauth.s1') ?? ''
    expect(raw).not.toContain('4826')
    expect(JSON.parse(raw)[ANA.member_id]).toMatchObject({ iterations: expect.any(Number), failed: 0 })
    expect(offlineProfiles('s1').map((p) => p.full_name)).toEqual(['Ana Torres'])
  })

  it('con el código correcto abre la sesión sin internet; el código queda solo en memoria', async () => {
    await rememberPin('s1', ANA, '4826')
    const s = await offlinePinLogin('s1', ANA.member_id, '4826')
    expect(s).toMatchObject({ user_id: ANA.user_id, member_id: ANA.member_id, store_id: 's1' })
    expect(parseOfflineSession(getOfflineSessionRaw())).toMatchObject({ user_id: ANA.user_id })
    expect(getOfflineSessionRaw()).not.toContain('4826')
    expect(heldPinFor(ANA.member_id)).toBe('4826')
    endOfflineSession()
    expect(getOfflineSessionRaw()).toBeNull()
    expect(heldPinFor(ANA.member_id)).toBeNull()
  })

  it('código incorrecto: cuenta intentos, bloquea a los 5 y borra a los 10', async () => {
    await rememberPin('s1', ANA, '4826')
    const e1 = await loginErr('1111')
    expect(e1).toMatchObject({ code: 'WRONG_PIN', attemptsLeft: LOCK_AFTER - 1 })
    for (let i = 0; i < 3; i++) await loginErr('1111')
    const e5 = await loginErr('1111')
    expect(e5.code).toBe('LOCKED')
    // Bloqueado: ni el código correcto entra.
    expect((await loginErr('4826')).code).toBe('LOCKED')
    expect(offlineProfiles('s1')[0]?.locked_until).toBeTruthy()
    // Pasado el bloqueo, otros 5 errores borran el verificador.
    const real = Date.now
    vi.spyOn(Date, 'now').mockImplementation(() => real() + 6 * 60_000)
    for (let i = 0; i < 4; i++) expect((await loginErr('1111')).code).toBe('WRONG_PIN')
    expect((await loginErr('1111')).code).toBe('WIPED')
    expect(offlineProfiles('s1')).toEqual([])
    expect((await loginErr('4826')).code).toBe('UNKNOWN')
    vi.restoreAllMocks()
  })

  it('un acierto reinicia el contador', async () => {
    await rememberPin('s1', ANA, '4826')
    await loginErr('0000'); await loginErr('0000')
    await offlinePinLogin('s1', ANA.member_id, '4826')
    expect((await loginErr('0000')).attemptsLeft).toBe(LOCK_AFTER - 1)
  })

  it(`vence a los ${MAX_AGE_DAYS} días sin entrar con internet`, async () => {
    await rememberPin('s1', ANA, '4826')
    const real = Date.now
    vi.spyOn(Date, 'now').mockImplementation(() => real() + (MAX_AGE_DAYS + 1) * 86_400_000)
    expect(offlineProfiles('s1')).toEqual([])
    expect((await loginErr('4826')).code).toBe('UNKNOWN')
    vi.restoreAllMocks()
  })

  it('sin los datos del usuario guardados en la computadora no se ofrece', async () => {
    await rememberPin('s1', ANA, '4826')
    localStorage.removeItem(`pos.ctx.${ANA.user_id}`)
    expect(offlineProfiles('s1')).toEqual([])
  })

  it('la lista de la nube quita a quien fue desactivado, bloqueado o se quedó sin código', async () => {
    await rememberPin('s1', ANA, '4826')
    pruneOfflinePins('s1', [{ member_id: ANA.member_id, has_pin: true, locked_until: null }])
    expect(offlineProfiles('s1')).toHaveLength(1)
    pruneOfflinePins('s1', [{ member_id: ANA.member_id, has_pin: true, locked_until: '2099-01-01T00:00:00Z' }])
    expect(offlineProfiles('s1')).toHaveLength(0)
    await rememberPin('s1', ANA, '4826')
    pruneOfflinePins('s1', [])
    expect(offlineProfiles('s1')).toHaveLength(0)
    await rememberPin('s1', ANA, '4826')
    forgetPin('s1', ANA.member_id)
    expect(offlineProfiles('s1')).toHaveLength(0)
  })

  it('cada tienda tiene sus propios verificadores', async () => {
    await rememberPin('s1', ANA, '4826')
    expect(offlineProfiles('s2')).toEqual([])
    await expect(offlinePinLogin('s2', ANA.member_id, '4826')).rejects.toMatchObject({ code: 'UNKNOWN' })
  })

  it('en el navegador no guarda nada', async () => {
    vi.unstubAllGlobals()
    await rememberPin('s1', ANA, '4826')
    expect(localStorage.getItem('pos.offauth.s1')).toBeNull()
    expect(getOfflineSessionRaw()).toBeNull()
  })

  it('las ventanas de imprimir no son la principal', () => {
    expect(isMainWindow()).toBe(true)
    vi.stubGlobal('__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'imprimir-1-1' } } })
    expect(isMainWindow()).toBe(false)
    vi.stubGlobal('__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } } })
    expect(isMainWindow()).toBe(true)
  })
})

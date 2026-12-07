import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkForUpdate, compareVersions } from './updates'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('versiones nuevas', () => {
  it('compara versiones por números, no como texto', () => {
    expect(compareVersions('1.0.10', '1.0.9')).toBeGreaterThan(0)
    expect(compareVersions('1.0.9', '1.0.10')).toBeLessThan(0)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('1.1.0', '1.0.99')).toBeGreaterThan(0)
  })
  it('en el navegador no revisa nada', async () => {
    const f = vi.fn(); vi.stubGlobal('fetch', f)
    expect(await checkForUpdate()).toBeNull()
    expect(f).not.toHaveBeenCalled()
  })
})

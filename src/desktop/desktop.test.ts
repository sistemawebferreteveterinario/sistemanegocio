import { afterEach, describe, expect, it, vi } from 'vitest'
import { isDesktop } from './platform'
import { openAppWindow } from './openWindow'
import { saveBlob } from './saveFile'
import { getLocalDb } from './localDb'
import { _resetConnection, checkConnection } from './connection'

afterEach(() => { vi.restoreAllMocks(); _resetConnection() })

describe('programa de escritorio (comportamiento en el navegador)', () => {
  it('en el navegador no se detecta como escritorio ni usa base local', async () => {
    expect(isDesktop()).toBe(false)
    expect(await getLocalDb()).toBeNull()
  })

  it('los tickets se abren en una ventana emergente, como siempre', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    openAppWindow('ticket/abc?imprimir=1', 'Ticket')
    expect(open).toHaveBeenCalledWith('/ticket/abc?imprimir=1', '_blank', 'noopener,width=440,height=760')
  })

  it('app de Android: el ticket se abre dentro de la app, sin imprimir automático', async () => {
    const { isAndroid, canPrintDialog, appKindLabel } = await import('./platform')
    expect(isAndroid()).toBe(false)
    expect(canPrintDialog()).toBe(true)
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 13; SM-A145M) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36')
    try {
      expect(isAndroid()).toBe(true)
      expect(canPrintDialog()).toBe(false)
      expect(appKindLabel()).toBe('App Android')
      const open = vi.spyOn(window, 'open').mockReturnValue(null)
      const pop = vi.fn(); window.addEventListener('popstate', pop)
      openAppWindow('ticket/abc?imprimir=1', 'Ticket')
      expect(open).not.toHaveBeenCalled()
      expect(window.location.pathname + window.location.search).toBe('/ticket/abc')
      openAppWindow('estado/c1?imprimir=1&desde=2026-01-01')
      expect(window.location.pathname + window.location.search).toBe('/estado/c1?desde=2026-01-01')
      expect(pop).toHaveBeenCalledTimes(2)
      window.removeEventListener('popstate', pop)
    } finally {
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
    }
  })

  it('los reportes se descargan con el nombre indicado', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const ok = await saveBlob(new Blob(['x']), 'ventas.pdf')
    expect(ok).toBe(true)
    expect(click).toHaveBeenCalled()
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('ventas.pdf')
  })

  it('sin red queda «sin internet»; con respuesta del servidor, «en línea»', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    expect(await checkConnection()).toBe('offline')
    onLine.mockReturnValue(true)
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
    expect(await checkConnection()).toBe('online')
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    expect(await checkConnection()).toBe('offline')
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchAndroidManifest, fetchDesktopManifest, formatSize, installerUrl, shareLinks, shareMessage, whatsappUrl } from './desktopDownload'

const ok = { version: '1.0.0', file: 'SistemaPOS-setup.exe', size: 9_157_321, sha256: 'a'.repeat(64), built_at: '2026-12-07T16:32:59Z' }
const reply = (body: unknown, type = 'application/json', status = 200) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } })))

describe('descarga del programa de escritorio', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('lee los datos del instalador publicado', async () => {
    reply(ok)
    const m = await fetchDesktopManifest()
    expect(m).toEqual(ok)
    expect(installerUrl(m!)).toMatch(/descargas\/SistemaPOS-setup\.exe$/)
    expect(formatSize(m!.size)).toBe('8.7 MB')
  })
  it('sin instalador publicado: null (404 o la página principal)', async () => {
    reply('no', 'text/plain', 404)
    expect(await fetchDesktopManifest()).toBeNull()
    reply('<!doctype html>', 'text/html')
    expect(await fetchDesktopManifest()).toBeNull()
  })
  it('rechaza datos raros (nombre de archivo o huella no válidos)', async () => {
    reply({ ...ok, file: '../otro.exe' })
    expect(await fetchDesktopManifest()).toBeNull()
    reply({ ...ok, sha256: 'xyz' })
    expect(await fetchDesktopManifest()).toBeNull()
  })
  it('app de Android: solo acepta un .apk', async () => {
    const apk = { ...ok, file: 'SistemaPOS.apk' }
    reply(apk)
    expect(await fetchAndroidManifest()).toEqual(apk)
    reply(ok)
    expect(await fetchAndroidManifest()).toBeNull()
    reply(apk)
    expect(await fetchDesktopManifest()).toBeNull()
  })
})

describe('compartir la app', () => {
  it('en la web arma los enlaces con la dirección actual', () => {
    expect(shareLinks(null, 'https://x.github.io', '/sistemanegocio/')).toEqual({
      web: 'https://x.github.io/sistemanegocio/',
      android: 'https://x.github.io/sistemanegocio/descargas/SistemaPOS.apk',
      windows: 'https://x.github.io/sistemanegocio/descargas/SistemaPOS-setup.exe',
    })
  })
  it('dentro de la app usa la dirección web fijada al compilar', () => {
    expect(shareLinks('https://x.github.io/sistemanegocio/', 'tauri://localhost', '/')?.android).toBe('https://x.github.io/sistemanegocio/descargas/SistemaPOS.apk')
    expect(shareLinks(null, 'tauri://localhost', '/')).toBeNull()
  })
  it('mensaje y enlace de WhatsApp', () => {
    const l = shareLinks(null, 'https://x.github.io', '/')!
    const msg = shareMessage('Agroveterinaria', l)
    expect(msg).toContain('Agroveterinaria')
    expect(msg).toContain(l.android)
    expect(msg).toContain(l.windows)
    expect(whatsappUrl(msg)).toMatch(/^https:\/\/wa\.me\/\?text=Instale%20el%20sistema/)
  })
})

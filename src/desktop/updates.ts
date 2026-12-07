/**
 * Versiones nuevas del programa (Windows) y de la app (Android).
 *
 * Windows: el complemento de actualización baja el instalador firmado, lo instala
 * y reinicia. Android: se avisa y se abre la descarga del APK en el navegador
 * (Android pide confirmar la instalación; fuera de Play Store no se puede evitar).
 */
import { z } from 'zod'
import { WEB_URL } from '@/features/settings/desktopDownload'
import { APP_VERSION, isAndroid, isDesktop } from './platform'

/** Compara versiones «1.0.12»: >0 si a es más nueva. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((x) => Number.parseInt(x, 10) || 0)
  const pb = b.split('.').map((x) => Number.parseInt(x, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

const androidManifest = z.object({ version: z.string().regex(/^\d+\.\d+\.\d+$/), file: z.string().regex(/^[A-Za-z0-9._-]+\.apk$/) })

export type AvailableUpdate =
  | { kind: 'windows'; version: string; install: (onProgress: (pct: number | null) => void) => Promise<void> }
  | { kind: 'android'; version: string; open: () => Promise<void> }

/** Revisa si hay una versión más nueva que la instalada. null si no hay (o sin internet). */
export async function checkForUpdate(): Promise<AvailableUpdate | null> {
  if (!isDesktop()) return null
  if (isAndroid()) {
    if (!WEB_URL || !APP_VERSION) return null
    const res = await fetch(`${WEB_URL}descargas/android.json`, { cache: 'no-store' })
    if (!res.ok) return null
    const m = androidManifest.safeParse(await res.json())
    if (!m.success || compareVersions(m.data.version, APP_VERSION) <= 0) return null
    const url = `${WEB_URL}descargas/${m.data.file}`
    return {
      kind: 'android', version: m.data.version,
      open: async () => { const { openUrl } = await import('@tauri-apps/plugin-opener'); await openUrl(url) },
    }
  }
  const { check } = await import('@tauri-apps/plugin-updater')
  const update = await check()
  if (!update) return null
  return {
    kind: 'windows', version: update.version,
    install: async (onProgress) => {
      let total = 0, done = 0
      await update.downloadAndInstall((e) => {
        if (e.event === 'Started') { total = e.data.contentLength ?? 0; onProgress(total ? 0 : null) }
        else if (e.event === 'Progress') { done += e.data.chunkLength; onProgress(total ? Math.min(100, Math.round((done / total) * 100)) : null) }
      })
      const { relaunch } = await import('@tauri-apps/plugin-process')
      await relaunch()
    },
  }
}

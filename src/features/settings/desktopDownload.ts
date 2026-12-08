import { z } from 'zod'

/** Datos del instalador publicado junto al sistema web (lo genera «Desplegar en GitHub Pages»). */
const schemaFor = (ext: 'exe' | 'apk') => z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  file: z.string().regex(new RegExp(`^[A-Za-z0-9._-]+\\.${ext}$`)),
  size: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  built_at: z.string(),
})
export type DesktopManifest = z.infer<ReturnType<typeof schemaFor>>

const base = () => `${import.meta.env.BASE_URL}descargas/`

async function fetchManifest(name: string, ext: 'exe' | 'apk'): Promise<DesktopManifest | null> {
  const res = await fetch(`${base()}${name}`, { cache: 'no-store' })
  if (!res.ok) return null
  const type = res.headers.get('content-type') ?? ''
  if (!type.includes('json')) return null // la web devuelve la página principal si no existe
  const parsed = schemaFor(ext).safeParse(await res.json())
  return parsed.success ? parsed.data : null
}

/** Instalador de Windows; null si todavía no hay uno publicado. */
export const fetchDesktopManifest = () => fetchManifest('escritorio.json', 'exe')
/** App de Android (APK); null si todavía no hay una publicada. */
export const fetchAndroidManifest = () => fetchManifest('android.json', 'apk')

export const installerUrl = (m: DesktopManifest) => `${base()}${m.file}`

/** Dirección del sistema web, para el programa de escritorio (se fija al compilar). */
export const WEB_URL: string | null = (() => {
  const v = import.meta.env.VITE_WEB_URL as string | undefined
  return v && /^https:\/\/[^\s]+$/.test(v) ? v : null
})()

export const formatSize = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`

/** Archivos fijos que publica «Desplegar en GitHub Pages» (siempre la última versión). */
export const APK_FILE = 'SistemaPOS.apk'
export const EXE_FILE = 'SistemaPOS-setup.exe'

/**
 * Enlaces públicos para instalar la app en otro equipo (para compartir con un trabajador).
 * Dentro de la app (Windows/Android) se usa la dirección web fijada al compilar.
 */
export function shareLinks(webUrl: string | null, origin: string, basePath: string) {
  const root = webUrl ?? (/^https?:\/\//.test(origin) ? new URL(basePath || '/', origin).href : null)
  if (!root) return null
  const dir = `${root.endsWith('/') ? root : `${root}/`}descargas/`
  return { web: root, android: `${dir}${APK_FILE}`, windows: `${dir}${EXE_FILE}` }
}

/** Mensaje listo para enviar por WhatsApp al trabajador. */
export function shareMessage(storeName: string, l: { web: string; android: string; windows: string }) {
  return [
    `Instale el sistema de ${storeName}:`,
    '',
    `Teléfono Android: ${l.android}`,
    `Computadora Windows: ${l.windows}`,
    '',
    'Abra el enlace, descargue e instale. Si el teléfono pregunta, permita instalar apps de esta fuente.',
    'Después avíseme: yo entro una vez en ese equipo para autorizarlo y usted entra tocando su nombre y escribiendo su código.',
  ].join('\n')
}

export const whatsappUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`

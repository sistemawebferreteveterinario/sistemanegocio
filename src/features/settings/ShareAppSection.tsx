import { useMemo, useState } from 'react'
import qrcode from 'qrcode-generator'
import { Check, Copy, MessageCircle, Share2, Smartphone, MonitorDown } from 'lucide-react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { useToast } from '@/components/ui/toastContext'
import { useStore } from '@/features/auth/useAuth'
import { isDesktop } from '@/desktop/platform'
import { shareLinks, shareMessage, whatsappUrl, WEB_URL } from './desktopDownload'

async function openExternal(url: string) {
  if (isDesktop()) { const { openUrl } = await import('@tauri-apps/plugin-opener'); await openUrl(url); return }
  window.open(url, '_blank', 'noopener,noreferrer')
}

async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch {
    // Respaldo para equipos sin acceso al portapapeles moderno.
    const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'
    document.body.appendChild(t); t.select()
    const ok = document.execCommand('copy'); t.remove(); return ok
  }
}

function Qr({ text, label }: { text: string; label: string }) {
  const svg = useMemo(() => { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 5, margin: 2, scalable: true }) }, [text])
  return <div className="size-40 shrink-0 rounded-xl border border-line bg-white p-1.5 [&>svg]:size-full" role="img" aria-label={label} data-testid="share-qr" dangerouslySetInnerHTML={{ __html: svg }} />
}

/** Compartir la app con un trabajador: enlaces de descarga por WhatsApp, copiar o QR. */
export function ShareAppSection() {
  const store = useStore()
  const toast = useToast()
  const [copied, setCopied] = useState<string | null>(null)
  const links = shareLinks(WEB_URL, window.location.origin, import.meta.env.BASE_URL)
  if (!links) return null
  const msg = shareMessage(store.store_name, links)
  const canShare = typeof navigator.share === 'function'

  const copy = async (key: string, text: string) => {
    if (await copyText(text)) { setCopied(key); toast.success('Copiado. Péguelo en WhatsApp o donde quiera enviarlo.'); setTimeout(() => setCopied(null), 2500) }
    else toast.error('No se pudo copiar. Mantenga presionado el enlace para copiarlo.')
  }
  const copyIcon = (k: string) => copied === k ? <Check className="size-4" /> : <Copy className="size-4" />

  return (
    <Card className="flex flex-col xl:col-span-2" data-testid="share-app">
      <div className="flex items-start gap-3 border-b border-line p-4">
        <span className="rounded-lg bg-brand-soft p-2 text-brand-ink"><Share2 className="size-5" aria-hidden="true" /></span>
        <div>
          <h2 className="font-semibold">Compartir la app con un trabajador</h2>
          <p className="text-sm text-gray-500">Envíele el enlace para que instale el sistema en su teléfono o en otra computadora y pueda vender.</p>
        </div>
      </div>
      <div className="space-y-4 p-4">
        <div className="flex flex-wrap gap-2">
          <Button icon={<MessageCircle className="size-4" />} onClick={() => { void openExternal(whatsappUrl(msg)).catch(() => toast.error('No se pudo abrir WhatsApp. Use «Copiar mensaje».')) }} data-testid="share-whatsapp">
            Enviar por WhatsApp
          </Button>
          <Button variant="secondary" icon={copyIcon('msg')} onClick={() => void copy('msg', msg)} data-testid="share-copy">Copiar mensaje</Button>
          {canShare && (
            <Button variant="secondary" icon={<Share2 className="size-4" />} onClick={() => { void navigator.share({ title: 'Sistema POS', text: msg }).catch(() => {}) }}>Compartir…</Button>
          )}
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="flex gap-4 rounded-xl border border-line p-3">
            <Qr text={links.android} label="QR para descargar la app de Android" />
            <div className="min-w-0 space-y-2 text-sm">
              <p className="flex items-center gap-2 font-semibold"><Smartphone className="size-4" aria-hidden="true" /> Teléfono Android</p>
              <p className="text-gray-600">El trabajador apunta la cámara de su teléfono a este QR y toca el enlace para descargar.</p>
              <p className="break-all font-mono text-xs text-gray-500">{links.android}</p>
              <Button size="sm" variant="ghost" icon={copyIcon('apk')} onClick={() => void copy('apk', links.android)}>Copiar enlace</Button>
            </div>
          </div>
          <div className="space-y-2 rounded-xl border border-line p-3 text-sm">
            <p className="flex items-center gap-2 font-semibold"><MonitorDown className="size-4" aria-hidden="true" /> Computadora Windows</p>
            <p className="text-gray-600">Abra este enlace en la otra computadora (por ejemplo desde WhatsApp Web) y ejecute el archivo descargado.</p>
            <p className="break-all font-mono text-xs text-gray-500">{links.windows}</p>
            <Button size="sm" variant="ghost" icon={copyIcon('exe')} onClick={() => void copy('exe', links.windows)}>Copiar enlace</Button>
          </div>
        </div>
        <Alert tone="info">
          Después de instalar, entre usted una vez en ese equipo con su correo para <strong>autorizarlo</strong>. Desde ahí el trabajador entra tocando su nombre y escribiendo su código.
          Créelo antes en <strong>Usuarios → Agregar usuario</strong> si todavía no existe.
        </Alert>
      </div>
    </Card>
  )
}

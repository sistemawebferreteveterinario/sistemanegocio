import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import qrcode from 'qrcode-generator'
import { Camera, CheckCircle2, Link2, MonitorSmartphone, ScanLine, Smartphone, Unlink } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { lookupCode } from '@/features/pos/pos.service'
import { toUserMessage } from '@/lib/errors'
import { cn } from '@/lib/cn'
import { CameraScanner, type ScanFeedback } from './CameraScanner'
import { cameraKind, isPhoneLike } from './camera'
import { linkQrText, linkTopic, parseLinkQr, realtimeTransport, startGuest, startHost, type Guest, type Host } from './link'
import { PhoneScanContext, usePhoneScan, type HostState } from './phoneScanContext'
import { focusedBarcodeField, useScanner } from './scanContext'
import { beep } from './feedback'
import {
  deviceLinkId, forgetGuestLink, hostAuto, hostLinkCode, hostWasPaired, retryDelay,
  saveGuestLink, savedGuestLink, setGuestAuto, setHostAuto, type SavedLink,
} from './pairing'

type CameraMode = 'local' | 'remote' | 'pair'

/** Pantallas donde la cámara lee un código tras otro (vender, compras). */
const continuousPath = (path: string) => path.startsWith('/pos') || path.startsWith('/compras')

/**
 * Escáner con el teléfono:
 *  - «Escanear aquí»: la cámara del teléfono funciona como lector en el mismo teléfono.
 *  - «Conectar a una computadora»: lo que lee el teléfono aparece en la computadora.
 * En la computadora, «Teléfono» muestra el QR para conectar uno o varios teléfonos.
 */
export function PhoneScanProvider({ children }: { children: ReactNode }) {
  const store = useStore()
  const { context, offlineSession: isOffline } = useAuth()
  const scanner = useScanner()
  const toast = useToast()
  const location = useLocation()
  const userName = context?.profile?.full_name?.trim() || context?.profile?.email || 'Usuario'

  const [dialog, setDialog] = useState(false)
  const [camera, setCamera] = useState<CameraMode | null>(null)
  const [hostState, setHost] = useState<HostState | null>(null)
  const [guestState, setGuest] = useState<Guest | null>(null)
  // Sin internet no hay conexión entre equipos.
  const host = isOffline ? null : hostState
  const guest = isOffline ? null : guestState
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const hostRef = useRef<Host | null>(null)
  const guestRef = useRef<Guest | null>(null)
  const field = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null)
  const deviceId = useMemo(() => deviceLinkId(), [])
  const phone = isPhoneLike()
  const storeId = store.store_id
  const [hostAutoOn, setHostAutoOn] = useState(() => hostAuto(storeId))
  const [saved, setSaved] = useState<SavedLink | null>(() => savedGuestLink(storeId))
  const [reconnecting, setReconnecting] = useState(false)

  // --- Computadora: recibir de los teléfonos --------------------------------
  const hostRetry = useRef<{ timer: ReturnType<typeof setTimeout> | null; attempt: number }>({ timer: null, attempt: 0 })
  const restartHostRef = useRef<() => void>(() => {})
  const startHosting = useCallback(async (opts: { renew?: boolean; auto?: boolean } = {}) => {
    if (hostRef.current) return
    if (hostRetry.current.timer) { clearTimeout(hostRetry.current.timer); hostRetry.current.timer = null }
    // El código es fijo en esta computadora: los teléfonos que ya se conectaron vuelven solos.
    const code = hostLinkCode(storeId, { renew: opts.renew })
    setHost({ code, status: 'starting', peers: [] })
    try {
      const t = await realtimeTransport(linkTopic(storeId, code))
      let known = new Set<string>()
      hostRef.current = startHost(t, {
        name: `${userName} · computadora`,
        // Si el cursor está en una casilla de código, el código se escribe ahí.
        onScan: (c) => scanner?.inject(c, focusedBarcodeField()),
        onPeers: (peers) => {
          for (const p of peers) if (!known.has(p.id)) toast.success(`Teléfono conectado: ${p.name}. Lo que escanee aparecerá aquí.`)
          for (const id of known) if (!peers.some((p) => p.id === id)) toast.info('Un teléfono se desconectó.')
          known = new Set(peers.map((p) => p.id))
          setHost((h) => (h ? { ...h, peers: [...peers] } : h))
        },
      })
      hostRetry.current.attempt = 0
      setHost((h) => (h ? { ...h, status: 'ready' } : h))
    } catch (e) {
      setHost({ code, status: 'error', error: toUserMessage(e), peers: [] })
      // Al entrar (automático) se reintenta solo, sin molestar.
      const wait = opts.auto ? retryDelay(hostRetry.current.attempt++) : null
      if (wait !== null) hostRetry.current.timer = setTimeout(() => { setHost(null); restartHostRef.current() }, wait)
    }
  }, [storeId, userName, scanner, toast])

  useEffect(() => { restartHostRef.current = () => { void startHosting({ auto: true }) } }, [startHosting])

  const stopHosting = useCallback(() => {
    if (hostRetry.current.timer) { clearTimeout(hostRetry.current.timer); hostRetry.current.timer = null }
    hostRef.current?.close(); hostRef.current = null; setHost(null)
  }, [])

  // Al entrar: si esta computadora ya tuvo un teléfono conectado, queda lista para recibir.
  useEffect(() => {
    if (phone || isOffline || !hostAutoOn || !hostWasPaired(storeId)) return
    const t = setTimeout(() => { void startHosting({ auto: true }) }, 0)
    return () => clearTimeout(t)
  }, [phone, isOffline, hostAutoOn, storeId, startHosting])

  // --- Teléfono: enviar a una computadora -----------------------------------
  const guestRetry = useRef<{ timer: ReturnType<typeof setTimeout> | null; attempt: number; busy: boolean }>({ timer: null, attempt: 0, busy: false })
  const reconnectRef = useRef<() => void>(() => {})

  const join = useCallback(async (code: string): Promise<Guest> => {
    guestRef.current?.close(); guestRef.current = null
    const t = await realtimeTransport(linkTopic(storeId, code))
    const g = await startGuest(t, {
      id: deviceId,
      name: `${userName} (teléfono)`,
      onLost: () => {
        guestRef.current = null; setGuest(null)
        if (savedGuestLink(storeId)?.auto) { toast.info('Se perdió la conexión con la computadora. Reconectando solo…'); reconnectRef.current() }
        else toast.error('Se perdió la conexión con la computadora. Vuelva a conectarse.')
      },
    })
    guestRef.current = g
    setGuest(g)
    const prev = savedGuestLink(storeId)
    const link = { code, hostName: g.hostName, auto: prev?.code === code ? prev.auto : true }
    saveGuestLink(storeId, link)
    setSaved(link)
    return g
  }, [storeId, deviceId, userName, toast])

  /** Reconectar solo a la última computadora (al entrar, al volver a la app o si se cortó). */
  const reconnect = useCallback((now = false) => {
    const r = guestRetry.current
    if (r.timer) { clearTimeout(r.timer); r.timer = null }
    const link = savedGuestLink(storeId)
    if (!phone || isOffline || !link?.auto || guestRef.current || r.busy) return
    const attempt = async () => {
      r.timer = null
      if (guestRef.current || !savedGuestLink(storeId)?.auto) return
      r.busy = true; setReconnecting(true)
      try {
        const g = await join(link.code)
        r.attempt = 0
        toast.success(`Conectado a ${g.hostName}. Lo que escanee aparece en la computadora.`)
      } catch {
        const wait = retryDelay(r.attempt++)
        if (wait !== null) r.timer = setTimeout(() => { void attempt() }, wait)
      } finally { r.busy = false; setReconnecting(false) }
    }
    if (now) void attempt()
    else r.timer = setTimeout(() => { void attempt() }, retryDelay(Math.min(r.attempt, 39)) ?? 60_000)
  }, [storeId, phone, isOffline, join, toast])
  useEffect(() => { reconnectRef.current = () => reconnect(false) }, [reconnect])

  // Al entrar y al volver a la app: conectar solo.
  useEffect(() => {
    if (!phone || isOffline) return
    const t = setTimeout(() => reconnect(true), 0)
    const onVisible = () => { if (document.visibilityState === 'visible') { guestRetry.current.attempt = 0; reconnect(true) } }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', onVisible) }
  }, [phone, isOffline, reconnect])

  const connectTo = useCallback(async (text: string): Promise<ScanFeedback> => {
    const link = parseLinkQr(text)
    if (!link) return { tone: 'error', text: 'Ese no es el QR de conexión. En la computadora toque «Teléfono» y lea el QR que aparece.' }
    if (link.storeId !== storeId) return { tone: 'error', text: 'Ese QR es de otro negocio.' }
    // Leer el QR = conectarse y recordar esta computadora para la próxima vez.
    saveGuestLink(storeId, { code: link.code, hostName: savedGuestLink(storeId)?.hostName ?? 'Computadora', auto: true })
    const g = await join(link.code)
    beep('ok')
    return { tone: 'ok', text: `Conectado a ${g.hostName}` }
  }, [storeId, join])

  /** Desconectar: deja de conectarse solo hasta que el usuario lo pida. */
  const disconnect = useCallback(() => {
    if (guestRetry.current.timer) { clearTimeout(guestRetry.current.timer); guestRetry.current.timer = null }
    guestRef.current?.close(); guestRef.current = null; setGuest(null)
    setGuestAuto(storeId, false); setSaved(savedGuestLink(storeId))
  }, [storeId])

  const reconnectNow = useCallback(() => {
    setGuestAuto(storeId, true); setSaved(savedGuestLink(storeId))
    guestRetry.current.attempt = 0
    reconnect(true)
  }, [storeId, reconnect])

  const toggleGuestAuto = useCallback((on: boolean) => { setGuestAuto(storeId, on); setSaved(savedGuestLink(storeId)) }, [storeId])
  const forget = useCallback(() => { disconnect(); forgetGuestLink(storeId); setSaved(null) }, [disconnect, storeId])
  const toggleHostAuto = useCallback((on: boolean) => { setHostAuto(storeId, on); setHostAutoOn(on) }, [storeId])

  useEffect(() => () => {
    hostRef.current?.close(); guestRef.current?.close()
    if (hostRetry.current.timer) clearTimeout(hostRetry.current.timer)
    if (guestRetry.current.timer) clearTimeout(guestRetry.current.timer)
  }, [])
  useEffect(() => {
    if (!isOffline) return
    hostRef.current?.close(); hostRef.current = null
    guestRef.current?.close(); guestRef.current = null
    const t = setTimeout(() => { setHost(null); setGuest(null) }, 0)
    return () => clearTimeout(t)
  }, [isOffline])

  // --- Lo que hace la cámara con cada código --------------------------------
  const describe = async (code: string): Promise<{ tone: ScanFeedback['tone']; name: string | null }> => {
    try {
      const r = await lookupCode(store.store_id, code)
      if (r.status === 'found') return { tone: 'ok', name: r.product.name }
      if (r.status === 'inactive') return { tone: 'warn', name: `${r.match.productName} (desactivado)` }
      return { tone: 'warn', name: null }
    } catch { return { tone: 'ok', name: null } }
  }

  const onCode = async (code: string): Promise<ScanFeedback | void> => {
    if (camera === 'pair' || parseLinkQr(code)) {
      setCamera(null)
      try {
        const fb = await connectTo(code)
        if (fb.tone === 'ok') { toast.success(`${fb.text}. Ahora lo que escanee aparece en la computadora.`); setDialog(true) } else toast.error(fb.text)
        return fb
      } catch (e) { toast.error(toUserMessage(e)); return }
    }
    if (camera === 'remote' && guestRef.current) {
      const [d] = await Promise.all([describe(code), guestRef.current.send(code)])
      beep(d.tone === 'ok' ? 'ok' : 'warn')
      return d.name
        ? { tone: d.tone, text: `Enviado: ${d.name}` }
        : { tone: 'warn', text: `Enviado: código ${code} (no está registrado; en la computadora puede registrarlo)` }
    }
    // Aquí mismo: igual que el lector USB.
    const keepOpen = continuousPath(location.pathname)
    const d = keepOpen ? await describe(code) : null
    scanner?.inject(code, field.current)
    if (!keepOpen) return
    return d?.name
      ? { tone: d.tone, text: location.pathname.startsWith('/pos') ? `Agregado: ${d.name}` : d.name }
      : { tone: 'warn', text: `Código ${code} no registrado` }
  }

  const openCamera = (mode: CameraMode) => {
    const a = document.activeElement
    field.current = a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement ? a : null
    setDialog(false)
    setError(null)
    setCamera(mode)
  }

  const open = useCallback(() => {
    // Teléfono conectado: el botón abre directo la cámara para la computadora.
    if (guestRef.current && cameraKind()) { openCamera('remote'); return }
    setDialog(true)
    if (!isPhoneLike() && !isOffline) void startHosting()
  }, [isOffline, startHosting])

  const api = useMemo(() => ({ open, host, guestName: guest?.hostName ?? null }), [open, host, guest])
  const kind = cameraKind()

  return (
    <PhoneScanContext.Provider value={api}>
      {children}
      {dialog && (
        <Dialog open onClose={() => setDialog(false)} size="md"
          title={<span className="inline-flex items-center gap-2"><ScanLine className="size-5" aria-hidden="true" /> {phone ? 'Escáner' : 'Usar el teléfono como lector'}</span>}
          footer={<Button variant="secondary" onClick={() => setDialog(false)}>{host?.peers.length || guest ? 'Listo' : 'Cerrar'}</Button>}>
          <div className="space-y-4" data-testid="phone-scan-dialog">
            {error && <Alert tone="error">{error}</Alert>}
            {phone ? (
              <PhoneOptions kind={kind} offline={isOffline} guest={guest} busy={busy} saved={saved} reconnecting={reconnecting}
                onLocal={() => openCamera('local')} onRemote={() => openCamera('remote')} onPair={() => openCamera('pair')}
                onReconnect={reconnectNow} onToggleAuto={toggleGuestAuto}
                onForget={() => { forget(); toast.info('Este teléfono olvidó la computadora. Para volver a usarlo, lea el QR otra vez.') }}
                onDisconnect={() => { disconnect(); toast.info('Teléfono desconectado. Ya no se conectará solo hasta que toque «Volver a conectar».') }} />
            ) : (
              <ComputerPanel host={host} offline={isOffline} onRetry={() => { stopHosting(); void startHosting() }}
                onStop={() => { stopHosting(); toast.info('Teléfonos desconectados.') }}
                autoOn={hostAutoOn} onToggleAuto={toggleHostAuto}
                onNewCode={() => { stopHosting(); void startHosting({ renew: true }); toast.info('QR nuevo: los teléfonos deben leerlo otra vez para conectarse.') }}
                onCamera={kind ? () => openCamera('local') : undefined} />
            )}
          </div>
        </Dialog>
      )}
      {camera && (
        <CameraScanner
          title={camera === 'pair' ? 'Conectar a una computadora' : camera === 'remote' ? `Escaneando para ${guest?.hostName ?? 'la computadora'}` : 'Escanear'}
          hint={camera === 'pair' ? 'Apunte al QR que muestra la computadora.' : camera === 'remote' ? 'Cada código aparece en la computadora al instante.' : continuousPath(location.pathname) ? 'Lea un producto tras otro.' : 'Lea el código del producto.'}
          continuous={camera === 'remote' || (camera === 'local' && continuousPath(location.pathname))}
          onCode={async (c) => { setBusy(true); try { return await onCode(c) } finally { setBusy(false) } }}
          onClose={() => setCamera(null)}
          extra={camera === 'remote' ? { label: 'Conexión: desconectar u opciones', onClick: () => { setCamera(null); setDialog(true) }, testId: 'camera-link-options' } : undefined} />
      )}
    </PhoneScanContext.Provider>
  )
}

function Choice({ icon: Icon, title, text, onClick, testId, tone = 'light' }: { icon: typeof Camera; title: string; text: string; onClick: () => void; testId?: string; tone?: 'light' | 'brand' }) {
  return (
    <button type="button" onClick={onClick} data-testid={testId}
      className={cn('flex w-full items-start gap-3 rounded-xl border p-4 text-left transition', tone === 'brand' ? 'border-brand bg-brand-soft hover:bg-brand/30' : 'border-line bg-white hover:bg-mist')}>
      <span className={cn('grid size-10 shrink-0 place-items-center rounded-lg', tone === 'brand' ? 'bg-brand text-ink' : 'bg-ink text-brand')}><Icon className="size-5" aria-hidden="true" /></span>
      <span><span className="block font-semibold">{title}</span><span className="block text-sm text-gray-600">{text}</span></span>
    </button>
  )
}

function AutoSwitch({ checked, onChange, label, testId }: { checked: boolean; onChange: (on: boolean) => void; label: string; testId: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-ink" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      <span>{label}</span>
    </label>
  )
}

function PhoneOptions({ kind, offline, guest, busy, saved, reconnecting, onLocal, onRemote, onPair, onDisconnect, onReconnect, onToggleAuto, onForget }: {
  kind: ReturnType<typeof cameraKind>; offline: boolean; guest: Guest | null; busy: boolean
  saved: SavedLink | null; reconnecting: boolean
  onLocal: () => void; onRemote: () => void; onPair: () => void; onDisconnect: () => void
  onReconnect: () => void; onToggleAuto: (on: boolean) => void; onForget: () => void
}) {
  if (!kind) {
    return <Alert tone="warning">Este navegador no puede leer códigos con la cámara. Use la app de Android del sistema (o Chrome en Android).</Alert>
  }
  return (
    <>
      <Choice icon={Camera} title="Escanear aquí en el teléfono" testId="scan-here"
        text="Para vender, consultar un producto o registrarlo con su código, en este mismo teléfono." onClick={onLocal} />
      {guest ? (
        <div className="space-y-3 rounded-xl border border-emerald-300 bg-emerald-50 p-4" data-testid="guest-connected">
          <p className="flex items-center gap-2 font-semibold text-emerald-800"><CheckCircle2 className="size-5" aria-hidden="true" /> Conectado a: {guest.hostName}</p>
          <p className="text-sm text-emerald-900">Lo que escanee aparece en esa computadora: en «Vender» se agrega a la venta; en un producto nuevo, llena su código.</p>
          <div className="flex flex-wrap gap-2">
            <Button icon={<ScanLine className="size-4" />} onClick={onRemote} disabled={busy}>Escanear para la computadora</Button>
            <Button variant="secondary" icon={<Unlink className="size-4" />} onClick={onDisconnect} data-testid="guest-disconnect">Desconectar</Button>
          </div>
          <AutoSwitch checked={saved?.auto ?? true} onChange={onToggleAuto} testId="guest-auto"
            label="Conectarme solo a esta computadora cada vez que entre" />
        </div>
      ) : offline ? (
        <Alert tone="warning">Sin internet no se puede conectar a una computadora. Puede escanear aquí en el teléfono.</Alert>
      ) : saved ? (
        <div className="space-y-3 rounded-xl border border-line bg-mist p-4" data-testid="guest-saved">
          <p className="flex items-center gap-2 font-semibold">
            {reconnecting ? <Spinner className="size-4" /> : <MonitorSmartphone className="size-5" aria-hidden="true" />}
            {reconnecting ? `Conectando a ${saved.hostName}…` : `Última computadora: ${saved.hostName}`}
          </p>
          {!reconnecting && saved.auto && <p className="text-sm text-gray-600">Se conectará sola cuando esa computadora tenga el sistema abierto.</p>}
          <div className="flex flex-wrap gap-2">
            <Button icon={<Link2 className="size-4" />} onClick={onReconnect} disabled={reconnecting} data-testid="guest-reconnect">Volver a conectar</Button>
            <Button variant="secondary" icon={<ScanLine className="size-4" />} onClick={onPair}>Leer otro QR</Button>
            <Button variant="ghost" onClick={onForget} data-testid="guest-forget">Olvidar</Button>
          </div>
          <AutoSwitch checked={saved.auto} onChange={onToggleAuto} testId="guest-auto"
            label="Conectarme solo a esta computadora cada vez que entre" />
        </div>
      ) : (
        <Choice icon={MonitorSmartphone} title="Conectar a una computadora" testId="scan-pair" tone="brand"
          text="En la computadora toque «Teléfono» (arriba) y lea con este teléfono el QR que aparece." onClick={onPair} />
      )}
    </>
  )
}

function QrCode({ text }: { text: string }) {
  const svg = useMemo(() => {
    const q = qrcode(0, 'M'); q.addData(text); q.make()
    return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true })
  }, [text])
  return <div className="mx-auto size-56 rounded-xl border border-line bg-white p-2 [&>svg]:size-full" role="img" aria-label="Código QR para conectar el teléfono" data-testid="link-qr" dangerouslySetInnerHTML={{ __html: svg }} />
}

function ComputerPanel({ host, offline, onRetry, onStop, onCamera, autoOn, onToggleAuto, onNewCode }: {
  host: HostState | null; offline: boolean; onRetry: () => void; onStop: () => void; onCamera?: () => void
  autoOn: boolean; onToggleAuto: (on: boolean) => void; onNewCode: () => void
}) {
  const store = useStore()
  if (offline) return <Alert tone="warning">Sin internet no se puede conectar un teléfono. Vuelva a intentarlo cuando haya conexión.</Alert>
  if (!host || host.status === 'starting') return <div className="flex items-center gap-2 py-8 text-sm text-gray-600"><Spinner className="size-4" /> Preparando la conexión…</div>
  if (host.status === 'error') return <div className="space-y-3"><Alert tone="error">{host.error}</Alert><Button onClick={onRetry}>Intentar de nuevo</Button></div>
  return (
    <div className="space-y-4">
      <ol className="space-y-2 text-sm">
        <li className="flex gap-2"><Step n={1} /><span>En el teléfono abra la app del sistema y toque <b>«Escanear»</b> (arriba).</span></li>
        <li className="flex gap-2"><Step n={2} /><span>Toque <b>«Conectar a una computadora»</b> y apunte a este QR.</span></li>
        <li className="flex gap-2"><Step n={3} /><span>Listo: lo que escanee el teléfono aparece aquí. En <b>Vender</b> se agrega a la venta; en un <b>producto nuevo</b> llena el código.</span></li>
      </ol>
      <QrCode text={linkQrText(store.store_id, host.code)} />
      <p className="text-center text-xs text-gray-500">Código de conexión: <span className="font-mono font-semibold tracking-widest text-ink" data-testid="link-code">{host.code}</span></p>
      {host.peers.length ? (
        <div className="space-y-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3" data-testid="host-peers">
          {host.peers.map((p) => (
            <p key={p.id} className="flex items-center gap-2 text-sm font-medium text-emerald-800">
              <Smartphone className="size-4" aria-hidden="true" /> {p.name} <span className="text-emerald-700">· conectado{p.scans ? ` · ${p.scans} leído${p.scans === 1 ? '' : 's'}` : ''}</span>
            </p>
          ))}
          <p className="text-xs text-emerald-900">Puede cerrar esta ventana: la conexión sigue mientras el sistema esté abierto, y la próxima vez que entren se conectan solos.</p>
          <Button size="sm" variant="secondary" icon={<Unlink className="size-4" />} onClick={onStop}>Desconectar teléfonos</Button>
        </div>
      ) : (
        <p className="flex items-center justify-center gap-2 text-sm text-gray-600"><Link2 className="size-4" aria-hidden="true" /> Esperando que un teléfono se conecte…</p>
      )}
      <div className="space-y-2 border-t border-line pt-3">
        <AutoSwitch checked={autoOn} onChange={onToggleAuto} testId="host-auto"
          label="Recibir de los teléfonos automáticamente al entrar (no hay que leer el QR cada vez)" />
        <button type="button" onClick={onNewCode} className="text-xs font-medium text-gray-600 underline hover:text-ink" data-testid="host-new-code">
          Cambiar el QR (los teléfonos conectados antes tendrán que leerlo de nuevo)
        </button>
      </div>
      {onCamera && <Button variant="secondary" size="sm" icon={<Camera className="size-4" />} onClick={onCamera}>Escanear con la cámara de este equipo</Button>}
    </div>
  )
}

const Step = ({ n }: { n: number }) => <span className="grid size-5 shrink-0 place-items-center rounded-full bg-ink text-xs font-bold text-brand">{n}</span>

/** Botón de la barra superior: «Escanear» en el teléfono, «Teléfono» en la computadora. */
export function ScanTopButton() {
  const ps = usePhoneScan()
  if (!ps) return null
  const phone = isPhoneLike()
  const linked = phone ? !!ps.guestName : (ps.host?.peers.length ?? 0) > 0
  const label = phone ? (ps.guestName ? 'Escanear → PC' : 'Escanear') : linked ? `Teléfono (${ps.host?.peers.length})` : 'Teléfono'
  return (
    <button type="button" onClick={ps.open} data-testid="scan-top"
      title={phone ? 'Escanear con la cámara' : 'Usar un teléfono como lector'}
      className={cn('inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium',
        linked ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-line bg-white text-graphite hover:bg-mist')}>
      {phone ? <ScanLine className="size-4" /> : <Smartphone className="size-4" />}
      <span className={phone ? '' : 'hidden sm:inline'}>{label}</span>
      {linked && <span className="size-2 rounded-full bg-emerald-500" aria-label="conectado" />}
    </button>
  )
}

import { useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { Building2, Download, ImagePlus, MonitorDown, Receipt, RefreshCw, Smartphone, Save, ShieldCheck, ShoppingCart, Trash2 } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { formatDateTime, formatMoney } from '@/lib/format'
import { parseDecimal } from '@/lib/numbers'
import { APP_VERSION, isAndroid, isDesktop } from '@/desktop/platform'
import { checkForUpdate, type AvailableUpdate } from '@/desktop/updates'
import { ShareAppSection } from './ShareAppSection'
import { fetchAndroidManifest, fetchDesktopManifest, formatSize, installerUrl, WEB_URL, type DesktopManifest } from './desktopDownload'
import {
  fetchSettings, LOGO_MAX_BYTES, removeLogo, saveSettings, saveStore, TIMEZONES, uploadLogo,
  type BusinessSettings, type StoreInfo,
} from './settings.service'

export function SettingsPage() {
  const store = useStore()
  const q = useQuery({ queryKey: ['settings', store.store_id], queryFn: () => fetchSettings(store.store_id) })
  if (q.isLoading) return <Spinner />
  if (q.error || !q.data) return <Alert tone="error">{toUserMessage(q.error)}</Alert>
  const { store: info, settings, logoUrl } = q.data
  return (
    <>
      <PageHeader title="Configuración" description="Datos del negocio, ticket y reglas de venta. Cada cambio queda registrado en la auditoría." />
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 xl:grid-cols-2">
        <BusinessSection key={`b-${info.name}-${info.timezone}`} info={info} />
        <LogoSection info={info} logoUrl={logoUrl} />
        <TicketSection key={`t-${settings.ticket_footer}-${settings.ticket_paper_width}`} info={info} settings={settings} logoUrl={logoUrl} />
        <SalesSection key={`s-${settings.max_discount_percent}-${settings.invoice_prefix}`} settings={settings} currency={info.currency_symbol} />
        <ShareAppSection />
        <DesktopSection timeZone={info.timezone} />
        <AndroidSection timeZone={info.timezone} />
      </div>
    </>
  )
}

function Section({ icon: Icon, title, description, children, footer }: { icon: typeof Building2; title: string; description: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <Card className="flex flex-col">
      <div className="flex items-start gap-3 border-b border-line p-4">
        <span className="rounded-lg bg-brand-soft p-2 text-brand-ink"><Icon className="size-5" aria-hidden="true" /></span>
        <div><h2 className="font-semibold">{title}</h2><p className="text-sm text-gray-500">{description}</p></div>
      </div>
      <div className="flex-1 space-y-4 p-4">{children}</div>
      {footer && <div className="flex justify-end border-t border-line bg-mist/40 px-4 py-3">{footer}</div>}
    </Card>
  )
}

function useSaved() {
  const qc = useQueryClient()
  const store = useStore()
  const { refreshContext } = useAuth()
  const toast = useToast()
  return async (msg: string) => {
    toast.success(msg)
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['settings', store.store_id] }),
      qc.invalidateQueries({ queryKey: ['ticket-store', store.store_id] }),
      qc.invalidateQueries({ queryKey: ['sales-settings', store.store_id] }),
      refreshContext(),
    ])
  }
}

const opt = (s: string) => (s.trim() ? s.trim() : null)

// ---------------------------------------------------------------------
function BusinessSection({ info }: { info: StoreInfo }) {
  const store = useStore()
  const saved = useSaved()
  const [f, setF] = useState({
    name: info.name, legal_name: info.legal_name ?? '', tax_id: info.tax_id ?? '', address: info.address ?? '',
    phone: info.phone ?? '', email: info.email ?? '', timezone: info.timezone,
  })
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  const m = useSafeMutation({
    mutationFn: () => saveStore(store.store_id, {
      name: f.name.trim(), legal_name: opt(f.legal_name), tax_id: opt(f.tax_id), address: opt(f.address),
      phone: opt(f.phone), email: opt(f.email), timezone: f.timezone,
    }),
    onSuccess: () => saved('Datos del negocio guardados.'),
  })
  const submit = () => {
    if (f.name.trim().length < 2) return setError('Escriba el nombre del negocio.')
    if (f.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) return setError('El correo no es válido.')
    setError(null)
    m.mutate()
  }
  const zones = TIMEZONES.includes(info.timezone) ? TIMEZONES : [info.timezone, ...TIMEZONES]
  return (
    <Section icon={Building2} title="Datos del negocio" description="Aparecen en tickets, recibos y estados de cuenta."
      footer={<Button onClick={submit} loading={m.isPending} icon={<Save className="size-4" />}>Guardar datos</Button>}>
      {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Nombre comercial" required value={f.name} onChange={set('name')} maxLength={120} containerClassName="sm:col-span-2" />
        <TextField label="Razón social" value={f.legal_name} onChange={set('legal_name')} maxLength={160} />
        <TextField label="RUC" value={f.tax_id} onChange={set('tax_id')} maxLength={40} />
        <TextField label="Dirección" value={f.address} onChange={set('address')} maxLength={300} containerClassName="sm:col-span-2" />
        <TextField label="Teléfono" value={f.phone} onChange={set('phone')} maxLength={40} inputMode="tel" />
        <TextField label="Correo" type="email" value={f.email} onChange={set('email')} maxLength={160} />
        <SelectField label="Zona horaria" value={f.timezone} onChange={set('timezone')} hint="Define el «día» de ventas, cierres y reportes.">
          {zones.map((z) => <option key={z} value={z}>{z.replace('America/', '').replace(/_/g, ' ')}</option>)}
        </SelectField>
        <TextField label="Moneda" value={`${info.currency_code} (${info.currency_symbol})`} disabled hint="Se define al crear el negocio." />
      </div>
    </Section>
  )
}

// ---------------------------------------------------------------------
function LogoSection({ info, logoUrl }: { info: StoreInfo; logoUrl: string | null }) {
  const store = useStore()
  const saved = useSaved()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const up = useSafeMutation({ mutationFn: (file: File) => uploadLogo(store.store_id, file, info.logo_path), onSuccess: () => saved('Logo actualizado.') })
  const rm = useSafeMutation({ mutationFn: () => removeLogo(store.store_id, info.logo_path as string), onSuccess: () => saved('Logo quitado.') })
  const onFile = (file: File | undefined) => {
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return setError('Use una imagen PNG, JPG o WEBP.')
    if (file.size > LOGO_MAX_BYTES) return setError('La imagen no debe superar 2 MB.')
    setError(null)
    up.mutate(file)
  }
  return (
    <Section icon={ImagePlus} title="Logo" description="Se imprime en el ticket si así lo configura. Mejor en blanco y negro, fondo blanco.">
      {(error || up.error || rm.error) && <Alert tone="error">{error ?? toUserMessage(up.error ?? rm.error)}</Alert>}
      <div className="flex flex-wrap items-center gap-4">
        <div className="grid size-32 place-items-center overflow-hidden rounded-xl border border-dashed border-line bg-white">
          {logoUrl ? <img src={logoUrl} alt="Logo actual" className="max-h-full max-w-full object-contain" /> : <span className="px-2 text-center text-xs text-gray-500">Sin logo</span>}
        </div>
        <div className="space-y-2">
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = '' }} />
          <Button variant="secondary" icon={<ImagePlus className="size-4" />} loading={up.isPending} onClick={() => input.current?.click()}>{logoUrl ? 'Cambiar logo' : 'Subir logo'}</Button>
          {info.logo_path && <Button variant="ghost" icon={<Trash2 className="size-4" />} loading={rm.isPending} onClick={() => rm.mutate()}>Quitar logo</Button>}
          <p className="text-xs text-gray-500">PNG, JPG o WEBP · máximo 2 MB.</p>
        </div>
      </div>
    </Section>
  )
}

// ---------------------------------------------------------------------
function TicketSection({ info, settings, logoUrl }: { info: StoreInfo; settings: BusinessSettings; logoUrl: string | null }) {
  const store = useStore()
  const saved = useSaved()
  const [width, setWidth] = useState(settings.ticket_paper_width)
  const [header, setHeader] = useState(settings.ticket_header ?? '')
  const [footer, setFooter] = useState(settings.ticket_footer ?? '')
  const [showLogo, setShowLogo] = useState(settings.ticket_show_logo)
  const m = useSafeMutation({
    mutationFn: () => saveSettings(store.store_id, { ticket_paper_width: width, ticket_header: opt(header), ticket_footer: opt(footer), ticket_show_logo: showLogo }),
    onSuccess: () => saved('Formato del ticket guardado.'),
  })
  return (
    <Section icon={Receipt} title="Ticket de venta" description="Así se ve el comprobante que se entrega al cliente."
      footer={<Button onClick={() => m.mutate()} loading={m.isPending} icon={<Save className="size-4" />}>Guardar ticket</Button>}>
      {m.error && <Alert tone="error">{toUserMessage(m.error)}</Alert>}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-[minmax(0,1fr)_200px]">
        <div className="space-y-3">
          <SelectField label="Ancho del papel" value={width} onChange={(e) => setWidth(e.target.value as BusinessSettings['ticket_paper_width'])}
            hint="La impresora AON PR-200 usa papel de 80 mm.">
            <option value="80mm">80 mm (térmica estándar)</option>
            <option value="58mm">58 mm (térmica pequeña)</option>
            <option value="letter">Carta (impresora normal)</option>
          </SelectField>
          <TextAreaField label="Texto arriba (opcional)" value={header} onChange={(e) => setHeader(e.target.value)} maxLength={500} rows={2} placeholder="Ej.: Ferretería y alimentos para animales" />
          <TextAreaField label="Texto al pie" value={footer} onChange={(e) => setFooter(e.target.value)} maxLength={500} rows={2} placeholder="Gracias por su compra" />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-ink" checked={showLogo} onChange={(e) => setShowLogo(e.target.checked)} />
            Imprimir el logo
          </label>
        </div>
        <div aria-label="Vista previa del ticket" className="h-fit rounded-md border border-line bg-white p-3 font-mono text-[10px] leading-tight shadow-sm">
          {showLogo && logoUrl && <img src={logoUrl} alt="" className="mx-auto mb-1 max-h-10 grayscale" />}
          <p className="text-center font-bold">{info.name}</p>
          {info.tax_id && <p className="text-center">RUC: {info.tax_id}</p>}
          {header && <p className="whitespace-pre-line text-center">{header}</p>}
          <p className="my-1 border-t border-dashed border-gray-400" />
          <p className="flex justify-between"><span>2 x Producto</span><span>{formatMoney(100, info.currency_symbol)}</span></p>
          <p className="flex justify-between font-bold"><span>TOTAL</span><span>{formatMoney(100, info.currency_symbol)}</span></p>
          <p className="my-1 border-t border-dashed border-gray-400" />
          {footer && <p className="whitespace-pre-line text-center">{footer}</p>}
          <p className="mt-1 text-center text-gray-400">(ejemplo)</p>
        </div>
      </div>
    </Section>
  )
}

// ---------------------------------------------------------------------
function SalesSection({ settings, currency }: { settings: BusinessSettings; currency: string }) {
  const store = useStore()
  const saved = useSaved()
  const [f, setF] = useState({
    max_discount_percent: String(settings.max_discount_percent),
    invoice_prefix: settings.invoice_prefix,
    default_credit_limit: String(settings.default_credit_limit),
    default_credit_days: settings.default_credit_days ? String(settings.default_credit_days) : '',
    session_idle_minutes: String(settings.session_idle_minutes),
    allow_negative_stock: settings.allow_negative_stock,
    require_open_cash_for_sales: settings.require_open_cash_for_sales,
    owner_cut_percent: String(settings.owner_cut_percent),
  })
  const [error, setError] = useState<string | null>(null)
  const m = useSafeMutation({
    mutationFn: (patch: Partial<BusinessSettings>) => saveSettings(store.store_id, patch),
    onSuccess: () => saved('Reglas de venta guardadas.'),
  })
  const submit = () => {
    const disc = parseDecimal(f.max_discount_percent)
    const limit = parseDecimal(f.default_credit_limit)
    const days = f.default_credit_days.trim() ? Number(f.default_credit_days) : null
    const idle = Number(f.session_idle_minutes)
    const prefix = f.invoice_prefix.trim().toUpperCase()
    const cut = parseDecimal(f.owner_cut_percent)
    if (disc === null || Number.isNaN(disc) || disc < 0 || disc > 100) return setError('El descuento máximo debe estar entre 0 y 100 %.')
    if (limit === null || Number.isNaN(limit) || limit < 0) return setError('El límite de crédito no es válido.')
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) return setError('Los días de crédito van de 1 a 365.')
    if (!Number.isInteger(idle) || idle < 5 || idle > 1440) return setError('El cierre por inactividad va de 5 a 1440 minutos.')
    if (!/^[A-Z0-9-]{0,8}$/.test(prefix)) return setError('El prefijo admite hasta 8 letras, números o guiones.')
    if (cut === null || Number.isNaN(cut) || cut < 0 || cut > 100 || Math.round(cut * 100) !== cut * 100) return setError('La parte del dueño debe estar entre 0 y 100 %.')
    setError(null)
    m.mutate({
      max_discount_percent: disc, default_credit_limit: limit, default_credit_days: days, session_idle_minutes: idle, invoice_prefix: prefix,
      allow_negative_stock: f.allow_negative_stock, require_open_cash_for_sales: f.require_open_cash_for_sales, owner_cut_percent: cut,
    })
  }
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  return (
    <Section icon={ShoppingCart} title="Reglas de venta y seguridad" description="Controles que el sistema aplica en cada venta."
      footer={<Button onClick={submit} loading={m.isPending} icon={<Save className="size-4" />}>Guardar reglas</Button>}>
      {(error || m.error) && <Alert tone="error">{error ?? toUserMessage(m.error)}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Descuento máximo del vendedor (%)" inputMode="decimal" value={f.max_discount_percent} onChange={set('max_discount_percent')} hint="Más que esto requiere autorización." />
        <TextField label="Prefijo de factura" value={f.invoice_prefix} onChange={set('invoice_prefix')} maxLength={8} hint={`Ej.: ${(f.invoice_prefix.trim().toUpperCase() || '')}${f.invoice_prefix.trim() ? '-' : ''}000123`} />
        <TextField label={`Límite de crédito para clientes nuevos (${currency})`} inputMode="decimal" value={f.default_credit_limit} onChange={set('default_credit_limit')} hint="0 = sin crédito hasta que se autorice." />
        <TextField label="Días de crédito por defecto" inputMode="numeric" value={f.default_credit_days} onChange={set('default_credit_days')} placeholder="30" />
        <TextField label="Parte del dueño (% de la ganancia)" inputMode="decimal" value={f.owner_cut_percent} onChange={set('owner_cut_percent')} data-testid="owner-cut"
          hint="Se aparta primero de la ganancia del día, antes de lo sacado y los salarios. Solo lo ve el administrador en el panel. 0 = no usar." />
      </div>
      <div className="space-y-3 rounded-lg border border-line p-3">
        <Toggle checked={f.require_open_cash_for_sales} onChange={(v) => setF((x) => ({ ...x, require_open_cash_for_sales: v }))}
          label="Exigir caja abierta para vender" hint="Recomendado: así todo el efectivo queda en un cierre de caja." />
        <Toggle checked={f.allow_negative_stock} onChange={(v) => setF((x) => ({ ...x, allow_negative_stock: v }))}
          label="Permitir vender sin existencia" hint="No recomendado: el inventario puede quedar negativo." />
      </div>
      <div className="flex items-start gap-3">
        <ShieldCheck className="mt-7 size-5 shrink-0 text-gray-400" aria-hidden="true" />
        <TextField label="Cerrar sesión tras inactividad (minutos)" inputMode="numeric" value={f.session_idle_minutes} onChange={set('session_idle_minutes')} hint="Protege la caja si alguien deja la computadora abierta." containerClassName="flex-1" />
      </div>
    </Section>
  )
}

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-ink" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span><span className="font-medium">{label}</span><span className="block text-gray-500">{hint}</span></span>
    </label>
  )
}

/** Descarga del programa de escritorio para Windows (trabaja sin internet). */
function DesktopSection({ timeZone }: { timeZone: string }) {
  const desktop = isDesktop() && !isAndroid()
  const q = useQuery({ queryKey: ['desktop-manifest'], queryFn: fetchDesktopManifest, enabled: !desktop, staleTime: 300_000 })
  return (
    <Section icon={MonitorDown} title="Programa de escritorio (Windows)"
      description="Para vender, cobrar y hacer caja aunque se vaya el internet. Instálelo en cada computadora de caja.">
      {desktop ? (
        <div className="space-y-2 text-sm" data-testid="desktop-installed">
          <p>Está usando el programa de escritorio{APP_VERSION ? <>, versión <strong>{APP_VERSION}</strong></> : null}.</p>
          <CheckUpdateNow />
          <p className="text-gray-600">
            Para instalarlo en otra computadora, abra el sistema web en el navegador de esa computadora
            {WEB_URL ? <> (<span className="break-all font-medium">{WEB_URL}</span>)</> : null} y entre a Configuración.
          </p>
        </div>
      ) : q.isLoading ? <Spinner /> : q.error ? <Alert tone="error">{toUserMessage(q.error)}</Alert> : !q.data ? (
        <Alert tone="info">Todavía no hay un instalador publicado. Se publica solo unos minutos después de cada actualización del sistema.</Alert>
      ) : (
        <div className="space-y-4" data-testid="desktop-download">
          <ManifestFacts m={q.data} timeZone={timeZone} />
          <a href={installerUrl(q.data)} download className="inline-flex h-11 items-center gap-2 rounded-xl bg-brand px-5 font-semibold text-ink hover:bg-brand-hover">
            <Download className="size-5" aria-hidden="true" /> Descargar para Windows
          </a>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-600">
            <li>Windows 10 u 11 de 64 bits. La primera instalación necesita internet.</li>
            <li>Abra el archivo descargado. No pide permisos de administrador.</li>
            <li>Si aparece «Windows protegió su PC»: <strong>Más información → Ejecutar de todas formas</strong> (el programa aún no tiene firma digital).</li>
            <li>Un administrador entra con su correo y activa el equipo; luego asigne su caja y serie en <strong>Usuarios → Equipos autorizados</strong>.</li>
          </ol>
          <details className="text-xs text-gray-500">
            <summary className="cursor-pointer">Huella de seguridad (SHA-256)</summary>
            <p className="mt-1 break-all font-mono">{q.data.sha256}</p>
          </details>
        </div>
      )}
    </Section>
  )
}

function ManifestFacts({ m, timeZone }: { m: DesktopManifest; timeZone: string }) {
  return (
    <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
      <div><dt className="text-gray-500">Versión</dt><dd className="font-semibold">{m.version}</dd></div>
      <div><dt className="text-gray-500">Tamaño</dt><dd className="font-semibold">{formatSize(m.size)}</dd></div>
      <div><dt className="text-gray-500">Generado</dt><dd className="font-semibold">{formatDateTime(m.built_at, timeZone)}</dd></div>
    </dl>
  )
}

/** Descarga de la app de Android (APK que se instala directo, sin Play Store). */
function AndroidSection({ timeZone }: { timeZone: string }) {
  const android = isAndroid()
  const q = useQuery({ queryKey: ['android-manifest'], queryFn: fetchAndroidManifest, enabled: !android, staleTime: 300_000 })
  return (
    <Section icon={Smartphone} title="App para Android"
      description="Consultar precios e inventario, vender, cobrar y hacer caja desde el teléfono o la tablet, también sin internet.">
      {android ? (
        <div className="space-y-2 text-sm" data-testid="android-installed">
          <p>Está usando la app de Android{APP_VERSION ? <>, versión <strong>{APP_VERSION}</strong></> : null}.</p>
          <CheckUpdateNow />
          <p className="text-gray-600">
            Para instalarla en otro teléfono, abra el sistema web en Chrome de ese teléfono
            {WEB_URL ? <> (<span className="break-all font-medium">{WEB_URL}</span>)</> : null} y entre a Configuración.
          </p>
        </div>
      ) : q.isLoading ? <Spinner /> : q.error ? <Alert tone="error">{toUserMessage(q.error)}</Alert> : !q.data ? (
        <Alert tone="info">Todavía no hay una app de Android publicada. Se publica sola unos minutos después de cada actualización del sistema.</Alert>
      ) : (
        <div className="space-y-4" data-testid="android-download">
          <ManifestFacts m={q.data} timeZone={timeZone} />
          <a href={installerUrl(q.data)} download className="inline-flex h-11 items-center gap-2 rounded-xl bg-brand px-5 font-semibold text-ink hover:bg-brand-hover">
            <Download className="size-5" aria-hidden="true" /> Descargar para Android
          </a>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-600">
            <li>Abra esta página en <strong>Chrome del teléfono</strong> y toque «Descargar para Android». Android 7 o más nuevo.</li>
            <li>Abra el archivo descargado. Si Android lo pide, permita <strong>instalar apps de esta fuente</strong> (Chrome).</li>
            <li>Si aparece «Play Protect»: <strong>Más detalles → Instalar de todas formas</strong> (la app no está en Play Store).</li>
            <li>Un administrador entra con su correo y activa el teléfono; para vender sin internet, asígnele su caja y su serie en <strong>Usuarios → Equipos autorizados</strong>.</li>
            <li>Para actualizar, descargue e instale la nueva encima: no se pierden los datos.</li>
          </ol>
          <details className="text-xs text-gray-500">
            <summary className="cursor-pointer">Huella de seguridad (SHA-256)</summary>
            <p className="mt-1 break-all font-mono">{q.data.sha256}</p>
          </details>
        </div>
      )}
    </Section>
  )
}

/** Buscar a mano una versión nueva del programa e instalarla. */
function CheckUpdateNow() {
  const [state, setState] = useState<{ kind: 'idle' | 'checking' | 'none' | 'error' | 'installing'; msg?: string; pct?: number | null }>({ kind: 'idle' })
  const [found, setFound] = useState<AvailableUpdate | null>(null)
  const search = async () => {
    setState({ kind: 'checking' }); setFound(null)
    try {
      const u = await checkForUpdate()
      if (u) { setFound(u); setState({ kind: 'idle' }) } else setState({ kind: 'none' })
    } catch (e) { setState({ kind: 'error', msg: toUserMessage(e) }) }
  }
  const install = async () => {
    if (!found) return
    setState({ kind: 'installing', pct: null })
    try {
      if (found.kind === 'windows') await found.install((pct) => setState({ kind: 'installing', pct }))
      else { await found.open(); setState({ kind: 'idle' }) }
    } catch (e) { setState({ kind: 'error', msg: toUserMessage(e) }) }
  }
  return (
    <div className="flex flex-wrap items-center gap-3 py-1" data-testid="check-update">
      {found ? (
        <Button onClick={() => void install()} loading={state.kind === 'installing'} icon={<Download className="size-4" />} data-testid="check-update-install">
          {state.kind === 'installing' ? `Instalando${state.pct != null ? ` ${state.pct} %` : '…'}` : `Instalar versión ${found.version}`}
        </Button>
      ) : (
        <Button variant="secondary" onClick={() => void search()} loading={state.kind === 'checking'} icon={<RefreshCw className="size-4" />} data-testid="check-update-btn">
          Buscar actualización
        </Button>
      )}
      {state.kind === 'none' && <span className="text-sm text-emerald-700">Ya tiene la versión más nueva.</span>}
      {state.kind === 'error' && <span className="text-sm text-red-700">No se pudo revisar: {state.msg}. Revise el internet.</span>}
      {found && state.kind !== 'installing' && <span className="text-sm text-gray-600">El programa se reinicia solo; lo guardado no se pierde.</span>}
    </div>
  )
}

/**
 * Impresión directa a la impresora de tickets (solo programa de escritorio).
 *
 * La configuración (impresora, papel, acentos, gaveta) es de ESTA computadora y
 * se guarda en ella. El logo del negocio se convierte una vez a puntos y se
 * guarda, para imprimirlo también sin internet.
 */
import { invoke } from '@tauri-apps/api/core'
import { AppError } from '@/lib/errors'
import { isAndroid, isDesktop } from './platform'
import { PAPERS, toRaster, type LogoMode, type PaperKey, type Raster } from './escpos'
import { buildSaleTicket, buildTestPage, type TicketSaleData, type TicketStoreData } from './ticketEscpos'

export interface PrinterSettings { printer: string; paper: PaperKey; accents: boolean; logo: boolean; logoMode: LogoMode; drawer: boolean }
const KEY = 'pos.printer'
const LOGO_KEY = 'pos.printer.logo'
const DEFAULTS: PrinterSettings = { printer: '', paper: '80', accents: true, logo: true, logoMode: 'columns', drawer: false }

export function getPrinterSettings(): PrinterSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<PrinterSettings> | null
    const s = { ...DEFAULTS, ...(raw ?? {}) }
    if (!(s.paper in PAPERS)) s.paper = '80'
    if (s.logoMode !== 'raster') s.logoMode = 'columns'
    return s
  } catch { return { ...DEFAULTS } }
}

export function savePrinterSettings(s: PrinterSettings) {
  localStorage.setItem(KEY, JSON.stringify(s))
  window.dispatchEvent(new Event('pos-printer-change'))
}

/** ¿Hay una impresora de tickets elegida en este equipo? */
export function directPrintReady(): boolean {
  return isDesktop() && !isAndroid() && !!getPrinterSettings().printer
}

export interface PrinterInfo { name: string; is_default: boolean }
export async function listPrinters(): Promise<PrinterInfo[]> {
  if (!isDesktop() || isAndroid()) return []
  try { return await invoke<PrinterInfo[]>('list_printers') } catch (e) { throw new AppError(String(e)) }
}

async function send(bytes: Uint8Array, job: string, printer = getPrinterSettings().printer) {
  if (!printer) throw new AppError('Elija la impresora de tickets en «Este equipo».')
  try {
    await invoke('print_raw', { printer, data: Array.from(bytes), job })
  } catch (e) {
    throw new AppError(typeof e === 'string' ? e : 'No se pudo imprimir en la impresora de tickets.')
  }
}

// ---------------------------------------------------------------------
// Logo: imagen → puntos de la impresora, guardado en la computadora
// ---------------------------------------------------------------------
interface LogoCache { storeId: string; source: string; paper: PaperKey; width: number; height: number; b64: string }

const toB64 = (u: Uint8Array) => { let s = ''; for (const b of u) s += String.fromCharCode(b); return btoa(s) }
const fromB64 = (b: string) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0))

/** Tamaño del logo: hasta 60 % del ancho del papel y 160 puntos de alto (~2 cm). */
export function logoSize(imgW: number, imgH: number, dots: number) {
  const maxW = Math.floor(dots * 0.6), maxH = 160
  const k = Math.min(maxW / imgW, maxH / imgH, 1)
  return { w: Math.max(8, Math.round(imgW * k)), h: Math.max(1, Math.round(imgH * k)) }
}

async function rasterizeLogo(url: string, dots: number): Promise<Raster> {
  const res = await fetch(url)
  if (!res.ok) throw new AppError('No se pudo descargar el logo.')
  const bmp = await createImageBitmap(await res.blob())
  const { w, h } = logoSize(bmp.width, bmp.height, dots)
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new AppError('No se pudo preparar el logo.')
  ctx.drawImage(bmp, 0, 0, w, h)
  return toRaster(ctx.getImageData(0, 0, w, h).data, w, h)
}

/**
 * Devuelve el logo en puntos. Con internet se prepara (y se guarda) si cambió el
 * logo o el papel; sin internet se usa el guardado.
 */
export async function logoFor(storeId: string, logoPath: string | null, logoUrl: string | null, paper: PaperKey): Promise<Raster | null> {
  let cache: LogoCache | null
  try { cache = JSON.parse(localStorage.getItem(LOGO_KEY) ?? 'null') as LogoCache | null } catch { cache = null }
  const same = cache && cache.storeId === storeId && cache.paper === paper && (logoPath === null || cache.source === logoPath)
  if (same && cache) return { width: cache.width, height: cache.height, data: fromB64(cache.b64) }
  if (!logoUrl || !logoPath) return null
  try {
    const r = await rasterizeLogo(logoUrl, PAPERS[paper].dots)
    localStorage.setItem(LOGO_KEY, JSON.stringify({ storeId, source: logoPath, paper, width: r.width, height: r.height, b64: toB64(r.data) } satisfies LogoCache))
    return r
  } catch {
    return null // sin logo antes que sin ticket
  }
}

export function forgetLogo() { localStorage.removeItem(LOGO_KEY) }

// ---------------------------------------------------------------------
// Imprimir
// ---------------------------------------------------------------------
type StoreWithLogo = TicketStoreData & { logo_path?: string | null; logoUrl?: string | null; ticket_show_logo?: boolean }

async function loadSale(saleId: string): Promise<{ sale: TicketSaleData; store: StoreWithLogo; storeId: string }> {
  const { fetchLocalTicket, LOCAL_PREFIX } = await import('./localTicket')
  if (saleId.startsWith(LOCAL_PREFIX)) {
    const t = await fetchLocalTicket(saleId)
    return { sale: t.sale as unknown as TicketSaleData, store: t.store, storeId: t.sale.store_id }
  }
  const { fetchSale, fetchTicketStore } = await import('@/features/sales/sales.service')
  const sale = await fetchSale(saleId)
  const store = await fetchTicketStore(sale.store_id)
  return { sale: sale as unknown as TicketSaleData, store, storeId: sale.store_id }
}

/** Imprime el ticket de una venta directo en la impresora de este equipo. */
export async function printSaleTicket(saleId: string, opts: { openDrawer?: boolean } = {}) {
  const set = getPrinterSettings()
  const { sale, store, storeId } = await loadSale(saleId)
  // Sin internet no se sabe si el negocio quitó el logo: se usa el guardado.
  const showLogo = set.logo && store.ticket_show_logo !== false
  const logo = showLogo ? await logoFor(storeId, store.logo_path ?? null, store.logoUrl ?? null, set.paper) : null
  const bytes = buildSaleTicket(sale, store, { paper: PAPERS[set.paper], accents: set.accents, logo, logoMode: set.logoMode, openDrawer: opts.openDrawer && set.drawer })
  await send(bytes, `Ticket ${sale.invoice_code}`)
}

/** Abre la gaveta de dinero (sin imprimir). */
export async function openCashDrawer() {
  const set = getPrinterSettings()
  if (!set.drawer) return
  await send(Uint8Array.from([0x1b, 0x40, 0x1b, 0x70, 0, 25, 250]), 'Abrir gaveta')
}

/** Hoja de prueba con la configuración que se está eligiendo (aún sin guardar). */
export async function printTestPage(set: PrinterSettings, store: { id: string; name: string; logo_path: string | null; logoUrl: string | null }) {
  const logo = set.logo ? await logoFor(store.id, store.logo_path, store.logoUrl, set.paper) : null
  const bytes = buildTestPage({ paper: PAPERS[set.paper], accents: set.accents, logo, logoMode: set.logoMode, openDrawer: set.drawer, storeName: store.name, printer: set.printer })
  await send(bytes, 'Prueba de impresión', set.printer)
}

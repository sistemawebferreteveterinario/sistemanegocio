/**
 * Lógica del editor de ventas (solo para MOSTRAR en el navegador).
 * Precios, descuentos, existencias, permisos y candados los vuelve a
 * validar PostgreSQL en public.edit_sale.
 */
import { exactLineTotal } from '@/lib/amountMath'
import { round2 } from '@/features/pos/cart'

export interface EditLine {
  key: string
  /** Línea de la venta original que se conserva (precio y costo originales). null = producto agregado. */
  sourceItemId: string | null
  productUnitId: string
  productName: string
  sku: string
  unitName: string
  price: number
  quantity: number
  allowsFraction: boolean
  /** Solo en líneas conservadas: cantidad y descuento originales. */
  origQuantity: number
  origDiscount: number
}

/** Descuento que conserva una línea original: proporcional a la cantidad, nunca mayor que el original. */
export function keptDiscount(l: EditLine): number {
  if (!l.sourceItemId || l.origDiscount <= 0 || l.origQuantity <= 0) return 0
  return round2((l.origDiscount * Math.min(l.quantity, l.origQuantity)) / l.origQuantity)
}

export function editLineTotal(l: EditLine): number {
  return round2(exactLineTotal(l.quantity, l.price) - keptDiscount(l))
}

export function editTotal(lines: EditLine[]): number {
  return round2(lines.reduce((s, l) => s + editLineTotal(l), 0))
}

export function lineProblem(l: EditLine): string | null {
  if (!(l.quantity > 0)) return 'Cantidad no válida'
  if (!l.allowsFraction && !Number.isInteger(l.quantity)) return `${l.unitName} no admite fracciones`
  return null
}

/** Líneas en el formato de public.edit_sale. */
export function toRpcItems(lines: EditLine[]) {
  return lines.map((l) => ({
    product_unit_id: l.productUnitId,
    quantity: l.quantity,
    discount_amount: keptDiscount(l),
    ...(l.sourceItemId ? { source_item_id: l.sourceItemId } : {}),
  }))
}

/** ¿Cambió algo respecto a la venta original? */
export function hasChanges(lines: EditLine[], originalCount: number, otherChanges: boolean): boolean {
  if (otherChanges) return true
  if (lines.length !== originalCount) return true
  return lines.some((l) => !l.sourceItemId || l.quantity !== l.origQuantity)
}

// ---------------------------------------------------------------------
// Fecha y hora en la zona del establecimiento (campo datetime-local)
// ---------------------------------------------------------------------
function zoneParts(ms: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms))
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  return { y: get('year'), mo: get('month'), d: get('day'), h: get('hour'), mi: get('minute'), s: get('second') }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** ISO → «2026-12-07T14:30» en la zona del establecimiento. */
export function isoToLocalInput(iso: string, timeZone: string): string {
  const p = zoneParts(new Date(iso).getTime(), timeZone)
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`
}

/** «2026-12-07T14:30» en la zona del establecimiento → ISO (UTC). null si no es válido. */
export function localInputToIso(value: string, timeZone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!m) return null
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number]
  const guess = Date.UTC(y, mo - 1, d, h, mi)
  const p = zoneParts(guess, timeZone)
  const offset = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - guess
  let ms = guess - offset
  // Corrección si el desfase cambia entre la estimación y el resultado.
  const p2 = zoneParts(ms, timeZone)
  const offset2 = Date.UTC(p2.y, p2.mo - 1, p2.d, p2.h, p2.mi, p2.s) - ms
  if (offset2 !== offset) ms = guess - offset2
  return new Date(ms).toISOString()
}

/** Las ventas solo se editan dentro de esta ventana (igual que en el servidor). */
export const EDIT_WINDOW_DAYS = 30

export function withinEditWindow(createdAt: string, now = Date.now()): boolean {
  return new Date(createdAt).getTime() >= now - EDIT_WINDOW_DAYS * 86_400_000
}

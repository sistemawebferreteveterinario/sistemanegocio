import { describe, expect, it } from 'vitest'
import { EscPos, PAPERS, encodeText, toRaster, wrap } from './escpos'
import { buildSaleTicket, buildTestPage, type TicketSaleData, type TicketStoreData } from './ticketEscpos'
import { logoSize } from './directPrint'

const latin = (b: Uint8Array) => Array.from(b, (c) => (c >= 0x20 && c < 0x7f) || c === 0x0a ? String.fromCharCode(c) : '·').join('')
const lines = (b: Uint8Array) => latin(b).split('\n')
const has = (b: Uint8Array, seq: number[]) => {
  outer: for (let i = 0; i <= b.length - seq.length; i++) { for (let j = 0; j < seq.length; j++) if (b[i + j] !== seq[j]) continue outer; return true }
  return false
}

describe('texto para la impresora', () => {
  it('acentos del español en PC850', () => {
    expect(encodeText('áéíóú ñÑ ¿¡ ½', true)).toEqual([0xa0, 0x82, 0xa1, 0xa2, 0xa3, 0x20, 0xa4, 0xa5, 0x20, 0xa8, 0xad, 0x20, 0xab])
  })
  it('sin acentos: quita tildes y cambia símbolos', () => {
    expect(String.fromCharCode(...encodeText('Atendió: Ñandú ½ lb ¿?', false))).toBe('Atendio: Nandu 1/2 lb ??')
  })
  it('espacios especiales de las fechas se vuelven espacios normales', () => {
    expect(String.fromCharCode(...encodeText('11:39 a. m.', true))).toBe('11:39 a. m.')
  })
  it('caracteres desconocidos no rompen el ticket', () => {
    expect(encodeText('ok 🐄', true)).toEqual([0x6f, 0x6b, 0x20, 0x3f])
  })
  it('parte renglones sin cortar palabras', () => {
    expect(wrap('Concentrado Engorde Cerdo · Saco 50 lb', 16)).toEqual(['Concentrado', 'Engorde Cerdo ·', 'Saco 50 lb'])
    expect(wrap('ABCDEFGHIJKLMNOPQRST', 8)).toEqual(['ABCDEFGH', 'IJKLMNOP', 'QRST'])
  })
})

describe('comandos', () => {
  it('etiqueta y valor ocupan exactamente el ancho del papel', () => {
    for (const k of ['58', '80', '80-42'] as const) {
      const p = new EscPos(PAPERS[k], true).pair('Subtotal', 'C$ 1,735.00')
      const row = lines(p.bytes()).find((l) => l.includes('Subtotal'))!
      expect(row.replace(/^.*?Subtotal/, 'Subtotal')).toHaveLength(PAPERS[k].cols)
    }
  })
  it('si la etiqueta es larga, baja de renglón y el valor queda a la derecha', () => {
    const p = new EscPos(PAPERS['58'], true).pair('Concentrado Engorde Cerdo para lechones x C$ 18.00', 'C$ 45.00')
    const ls = lines(p.bytes()).filter(Boolean)
    expect(ls.length).toBeGreaterThan(1)
    expect(ls[ls.length - 1]!.endsWith('C$ 45.00')).toBe(true)
  })
  it('reinicia, elige PC850, corta y abre la gaveta', () => {
    const b = new EscPos(PAPERS['80'], true).drawer().line('x').cut().bytes()
    expect(Array.from(b.slice(0, 5))).toEqual([0x1b, 0x40, 0x1b, 0x74, 2])
    expect(has(b, [0x1b, 0x70, 0, 25, 250])).toBe(true)
    expect(has(b, [0x1d, 0x56, 0x42, 0])).toBe(true)
  })
  it('sin acentos no cambia la página de códigos', () => {
    expect(has(new EscPos(PAPERS['80'], false).bytes(), [0x1b, 0x74])).toBe(false)
  })
})

describe('logo', () => {
  it('blanco/negro con difuminado; lo transparente es blanco; ancho múltiplo de 8', () => {
    const w = 10, h = 2
    const rgba = new Uint8Array(w * h * 4)
    for (let x = 0; x < w; x++) { rgba.set([0, 0, 0, 255], x * 4); rgba.set([0, 0, 0, 0], (w + x) * 4) }
    const r = toRaster(rgba, w, h)
    expect(r.width).toBe(16)
    expect(Array.from(r.data)).toEqual([0xff, 0xc0, 0x00, 0x00])
  })
  it('gris medio sale como trama (mitad de puntos)', () => {
    const w = 16, h = 16
    const rgba = new Uint8Array(w * h * 4).fill(128); for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255
    const r = toRaster(rgba, w, h)
    const black = Array.from(r.data).reduce((a, b) => a + b.toString(2).split('1').length - 1, 0)
    expect(black / (w * h)).toBeGreaterThan(0.4)
    expect(black / (w * h)).toBeLessThan(0.6)
  })
  it('tamaño: hasta 60 % del papel y 160 puntos de alto, sin agrandar', () => {
    expect(logoSize(1000, 500, 576)).toEqual({ w: 320, h: 160 })
    expect(logoSize(2000, 400, 576)).toEqual({ w: 345, h: 69 })
    expect(logoSize(100, 50, 576)).toEqual({ w: 100, h: 50 })
  })
  it('forma compatible (predeterminada): ESC * de 24 puntos, columna por columna, sin GS v 0', () => {
    // 8 de ancho, 30 de alto: la primera columna toda negra, el resto blanco.
    const r = { width: 8, height: 30, data: new Uint8Array(30).fill(0x80) }
    const b = new EscPos(PAPERS['80']).image(r).bytes()
    expect(has(b, [0x1b, 0x33, 24])).toBe(true) // renglones pegados
    // Franja 1 (24 puntos): columna 0 = 3 bytes llenos, columnas 1..7 vacías.
    expect(has(b, [0x1b, 0x2a, 33, 8, 0, 0xff, 0xff, 0xff, 0, 0, 0])).toBe(true)
    // Franja 2 (6 puntos restantes): solo los 6 bits de arriba del primer byte.
    expect(has(b, [0x1b, 0x2a, 33, 8, 0, 0xfc, 0, 0])).toBe(true)
    expect(has(b, [0x1b, 0x32])).toBe(true) // vuelve al renglón normal
    expect(has(b, [0x1d, 0x76, 0x30])).toBe(false)
  })
  it('forma compatible: al leer los comandos como la impresora sale la misma imagen', () => {
    const w = 40, h = 53, bpr = w / 8
    const data = new Uint8Array(bpr * h).map((_, i) => (i * 37 + 11) & 0xff)
    const b = new EscPos(PAPERS['80']).image({ width: w, height: h, data }).bytes()
    const got = new Uint8Array(bpr * h)
    let band = 0
    for (let i = 0; i < b.length - 4; i++) {
      if (b[i] !== 0x1b || b[i + 1] !== 0x2a || b[i + 2] !== 33) continue
      const n = b[i + 3]! + b[i + 4]! * 256
      expect(n).toBe(w)
      for (let x = 0; x < n; x++) for (let k = 0; k < 3; k++) {
        const byte = b[i + 5 + x * 3 + k]!
        for (let bit = 0; bit < 8; bit++) {
          const y = band * 24 + k * 8 + bit
          if (y < h && byte & (0x80 >> bit)) got[y * bpr + (x >> 3)]! |= 0x80 >> (x & 7)
        }
      }
      i += 4 + n * 3; band++
    }
    expect(band).toBe(Math.ceil(h / 24))
    expect(Array.from(got)).toEqual(Array.from(data))
  })
  it('la imagen va en franjas GS v 0 con el ancho en bytes', () => {
    const r = { width: 16, height: 200, data: new Uint8Array(2 * 200) }
    const b = new EscPos(PAPERS['80']).image(r, 'raster').bytes()
    expect(has(b, [0x1d, 0x76, 0x30, 0, 2, 0, 128, 0])).toBe(true)
    expect(has(b, [0x1d, 0x76, 0x30, 0, 2, 0, 72, 0])).toBe(true)
  })
})

const store: TicketStoreData = { name: 'Agroveterinaria El Campo', legal_name: 'El Campo S.A.', tax_id: 'J0310000000000', address: 'Masaya', phone: '2522-0000',
  currency_symbol: 'C$', timezone: 'America/Managua', ticket_header: '¡Gracias por preferirnos!', ticket_footer: 'No se aceptan devoluciones de medicamentos' }
const sale = (o: Partial<TicketSaleData> = {}): TicketSaleData => ({
  invoice_code: 'F1-000042', created_at: '2026-12-07T17:39:00Z', seller_name: 'Ana Torres', customer_id: null, customer_name: 'Don Pedro', status: 'completed',
  items: [
    { product_name: 'Concentrado Engorde Cerdo', quantity: 2.5, unit_name: 'Libra', unit_symbol: 'lb', unit_price: 18, discount_amount: 0, line_total: 45 },
    { product_name: 'Concentrado Engorde Cerdo', quantity: 1, unit_name: 'Saco 50 lb', unit_symbol: 'saco', unit_price: 850, discount_amount: 50, line_total: 800 },
  ],
  subtotal: 895, discount_total: 50, total: 845, payments: [{ method: 'cash', amount: 845 }], cash_received: 1000, change_amount: 155,
  credit_amount: 0, customer_prev_balance: 0, customer_new_balance: 0, due_date: null, ...o,
})

describe('ticket de venta', () => {
  it('trae lo mismo que el ticket en pantalla', () => {
    const t = latin(buildSaleTicket(sale(), store, { paper: PAPERS['80'], accents: false }))
    for (const s of ['Agroveterinaria El Campo', 'RUC: J0310000000000', 'Factura: ', 'F1-000042', 'Atendio: Ana Torres', 'Cliente: Don Pedro',
      '2.5 lb x C$ 18.00', 'C$ 45.00', 'Concentrado Engorde Cerdo - Saco 50 lb', '1 saco x C$ 850.00', '-C$ 50.00', 'Total linea',
      'Articulos: 2', 'Subtotal', 'TOTAL', 'C$ 845.00', 'Efectivo', 'Recibido', 'C$ 1,000.00', 'Vuelto', 'C$ 155.00',
      'No se aceptan devoluciones de medicamentos', 'Gracias por su compra']) expect(t).toContain(s)
    expect(t).not.toContain('ESTADO DE CUENTA')
  })
  it('ningún renglón pasa del ancho del papel', () => {
    for (const k of ['58', '80', '80-42'] as const) {
      const b = buildSaleTicket(sale({ customer_name: 'Cliente con un nombre muy largo para el papel angosto de 58 milímetros' }), store, { paper: PAPERS[k], accents: false })
      // Se quitan los comandos (bytes de control) antes de medir.
      const text = Array.from(b).filter((c) => c === 0x0a || (c >= 0x20 && c < 0x7f)).map((c) => String.fromCharCode(c)).join('')
      for (const l of text.split('\n')) expect(l.replace(/^[@!Ead]+/, '').length).toBeLessThanOrEqual(PAPERS[k].cols + 3)
    }
  })
  it('al crédito: estado de cuenta, vencimiento y firma', () => {
    const t = latin(buildSaleTicket(sale({ customer_id: 'c1', payments: [], cash_received: 0, change_amount: 0, credit_amount: 845, customer_prev_balance: 200, customer_new_balance: 1045, due_date: '2026-12-22' }),
      store, { paper: PAPERS['58'], accents: false }))
    for (const s of ['ESTADO DE CUENTA', 'Debia antes', 'C$ 200.00', 'DEBE EN TOTAL', 'C$ 1,045.00', 'Esta compra vence', 'Firma del cliente']) expect(t).toContain(s)
  })
  it('anulada lo dice; con logo y gaveta incluye la imagen y el pulso', () => {
    const b = buildSaleTicket(sale({ status: 'voided' }), store, { paper: PAPERS['80'], accents: true, openDrawer: true, logo: { width: 8, height: 1, data: Uint8Array.of(0xff) } })
    expect(latin(b)).toContain('*** VENTA ANULADA ***')
    expect(has(b, [0x1b, 0x70, 0, 25, 250])).toBe(true)
    expect(has(b, [0x1b, 0x2a, 33, 8, 0, 0x80, 0, 0])).toBe(true)
    const fast = buildSaleTicket(sale(), store, { paper: PAPERS['80'], accents: true, logoMode: 'raster', logo: { width: 8, height: 1, data: Uint8Array.of(0xff) } })
    expect(has(fast, [0x1d, 0x76, 0x30, 0, 1, 0, 1, 0, 0xff])).toBe(true)
  })
  it('hoja de prueba con regla del ancho exacto', () => {
    const t = latin(buildTestPage({ paper: PAPERS['58'], accents: false, storeName: 'Mi tienda', printer: 'XP-58' }))
    expect(t).toContain('12345678901234567890123456789012')
    expect(t).toContain('Impresora: XP-58')
  })
})

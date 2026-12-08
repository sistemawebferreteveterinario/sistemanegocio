import { useCallback, useEffect, useRef, useState } from 'react'
import { getSupabase } from '@/lib/supabase'
import { toUserMessage } from '@/lib/errors'
import { resolveCode } from '@/features/scanner/scanner.service'
import { productThumbUrls } from './catalog.service'
import { fetchOnlineProduct, isLookupCode, suggestedDescription, suggestedName, type OnlineProduct } from './productLookup'

export type FilledField = 'name' | 'description' | 'image'
export interface FormSnapshot { name: string; description: string; image: File | null }

export type AssistState =
  | { kind: 'idle' }
  | { kind: 'checking'; code: string }
  | { kind: 'exists'; code: string; productId: string; name: string; inactive: boolean; imageUrl: string | null }
  | { kind: 'searching'; code: string }
  | { kind: 'found'; code: string; product: OnlineProduct; filled: FilledField[]; previous: FormSnapshot }
  | { kind: 'notfound'; code: string }
  | { kind: 'offline'; code: string }
  | { kind: 'error'; code: string; message: string }

/**
 * Al escanear o escribir el código de barras de un producto nuevo:
 *  1. Si ya está registrado en el negocio, avisa (con su foto) para no repetirlo.
 *  2. Si no, lo busca en internet y llena los campos que estén vacíos.
 */
export function useBarcodeAssist(opts: {
  storeId: string
  offline: boolean
  snapshot: () => FormSnapshot
  fill: (patch: Partial<FormSnapshot>) => void
}) {
  const [state, setState] = useState<AssistState>({ kind: 'idle' })
  const seq = useRef(0)
  const last = useRef('')
  const optsRef = useRef(opts)
  useEffect(() => { optsRef.current = opts })

  const check = useCallback(async (raw: string, force = false) => {
    const code = raw.trim()
    if (!code) { last.current = ''; seq.current++; setState({ kind: 'idle' }); return }
    if (code === last.current && !force) return
    last.current = code
    const my = ++seq.current
    const alive = () => my === seq.current
    const { storeId, offline } = optsRef.current
    setState({ kind: 'checking', code })
    try {
      const match = await resolveCode(storeId, code)
      if (!alive()) return
      if (match) {
        let imageUrl: string | null = null
        try {
          const { data } = await getSupabase().from('products').select('image_path').eq('id', match.productId).maybeSingle()
          if (data?.image_path) imageUrl = (await productThumbUrls([data.image_path]))[data.image_path] ?? null
        } catch { /* sin foto */ }
        if (alive()) setState({ kind: 'exists', code, productId: match.productId, name: match.productName, inactive: match.inactive, imageUrl })
        return
      }
    } catch {
      // Sin conexión con la base: se sigue sin la verificación.
    }
    if (!isLookupCode(code)) { if (alive()) setState({ kind: 'idle' }); return }
    if (offline) { setState({ kind: 'offline', code }); return }
    setState({ kind: 'searching', code })
    try {
      const product = await fetchOnlineProduct(storeId, code)
      if (!alive()) return
      if (!product) { setState({ kind: 'notfound', code }); return }
      const previous = optsRef.current.snapshot()
      const patch: Partial<FormSnapshot> = {}
      const filled: FilledField[] = []
      if (!previous.name.trim()) { patch.name = suggestedName(product); filled.push('name') }
      const desc = suggestedDescription(product)
      if (!previous.description.trim() && desc) { patch.description = desc; filled.push('description') }
      if (!previous.image && product.image) { patch.image = product.image; filled.push('image') }
      if (filled.length) optsRef.current.fill(patch)
      setState({ kind: 'found', code, product, filled, previous })
    } catch (e) {
      if (alive()) setState({ kind: 'error', code, message: toUserMessage(e) })
    }
  }, [])

  /** Usar los datos de internet aunque los campos ya tengan algo escrito. */
  const applyAll = useCallback(() => {
    setState((s) => {
      if (s.kind !== 'found') return s
      const patch: Partial<FormSnapshot> = { name: suggestedName(s.product) }
      const desc = suggestedDescription(s.product)
      if (desc) patch.description = desc
      if (s.product.image) patch.image = s.product.image
      optsRef.current.fill(patch)
      return { ...s, filled: Object.keys(patch) as FilledField[] }
    })
  }, [])

  /** Devuelve los campos a como estaban antes de llenarlos. */
  const undo = useCallback(() => {
    setState((s) => {
      if (s.kind !== 'found') return s
      const patch: Partial<FormSnapshot> = {}
      for (const f of s.filled) patch[f] = s.previous[f] as never
      optsRef.current.fill(patch)
      return { ...s, filled: [] }
    })
  }, [])

  return { state, check, applyAll, undo }
}

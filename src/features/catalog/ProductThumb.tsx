import { useState } from 'react'
import { Package } from 'lucide-react'
import { cn } from '@/lib/cn'

/** Miniatura cuadrada del producto; si no tiene imagen, un ícono. */
export function ProductThumb({ url, name, className }: { url?: string | undefined; name: string; className?: string }) {
  const [broken, setBroken] = useState(false)
  return (
    <span className={cn('grid shrink-0 place-items-center overflow-hidden rounded-lg border border-line bg-mist', className ?? 'size-10')}>
      {url && !broken
        ? <img src={url} alt={name} loading="lazy" decoding="async" className="size-full object-cover" onError={() => setBroken(true)} />
        : <Package className="size-1/2 text-gray-300" aria-hidden="true" />}
    </span>
  )
}

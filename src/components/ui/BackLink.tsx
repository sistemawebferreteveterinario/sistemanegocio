import { useNavigate } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { cn } from '@/lib/cn'
import { canGoBack } from '@/lib/history'


/**
 * «← Volver»: regresa a la pantalla anterior tal como estaba (misma
 * búsqueda, filtros y posición). Si se entró directo (enlace o recarga),
 * va a `fallback`.
 */
export function BackLink({ fallback, label = 'Volver', className }: { fallback: string; label?: string; className?: string }) {
  const navigate = useNavigate()
  return (
    <button type="button" data-testid="back"
      onClick={() => (canGoBack() ? navigate(-1) : navigate(fallback))}
      className={cn('mb-3 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-sm font-medium text-gray-600 hover:bg-mist hover:text-ink', className)}>
      <ArrowLeft className="size-4" /> {label}
    </button>
  )
}

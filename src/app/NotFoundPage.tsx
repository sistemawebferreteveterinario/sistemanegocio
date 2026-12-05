import { Link } from 'react-router-dom'
import { Compass } from 'lucide-react'
import { EmptyState } from '@/components/ui/EmptyState'

export function NotFoundPage() {
  return (
    <EmptyState
      icon={Compass}
      title="Página no encontrada"
      description="La dirección no existe o el módulo aún no está disponible."
      action={<Link to="/" className="text-sm font-semibold underline underline-offset-4">Ir al panel</Link>}
    />
  )
}

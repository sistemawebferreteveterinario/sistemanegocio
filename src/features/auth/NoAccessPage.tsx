import { Navigate } from 'react-router-dom'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { AuthLayout } from './AuthLayout'
import { useAuth } from './useAuth'

export function NoAccessPage() {
  const { context, signOut, session, userId, refreshContext } = useAuth()
  if (!userId) return <Navigate to="/ingresar" replace />
  if (context && context.stores.length > 0) return <Navigate to="/" replace />
  return (
    <AuthLayout title="Sin acceso a establecimientos">
      <Alert tone="warning">
        Su usuario ({session?.user.email ?? context?.profile?.full_name ?? ''}) no está asignado a ningún establecimiento activo o fue desactivado.
        Comuníquese con el administrador.
      </Alert>
      <div className="mt-4 flex gap-2">
        <Button variant="secondary" onClick={() => void refreshContext()}>Verificar de nuevo</Button>
        <Button variant="dark" onClick={() => void signOut()}>Cerrar sesión</Button>
      </div>
    </AuthLayout>
  )
}

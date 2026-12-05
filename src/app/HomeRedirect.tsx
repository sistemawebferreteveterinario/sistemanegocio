import { Navigate } from 'react-router-dom'
import { useAuth } from '@/features/auth/useAuth'
import { DashboardPage } from '@/features/dashboard/DashboardPage'

/** Muestra el panel si el rol lo permite; de lo contrario, lleva al perfil. */
export function HomeRoute() {
  const { can } = useAuth()
  if (can('dashboard.view')) return <DashboardPage />
  return <Navigate to="/perfil" replace />
}

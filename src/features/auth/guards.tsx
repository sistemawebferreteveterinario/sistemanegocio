import type { ReactNode } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { ShieldAlert } from 'lucide-react'
import { PageLoader } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { toUserMessage } from '@/lib/errors'
import { useAuth } from './useAuth'
import type { PermissionRequirement } from './permissions'
import { getDevice, setupSkipped } from './device'

/** Exige sesión iniciada. */
export function RequireAuth() {
  const { initializing, session, recoveryMode } = useAuth()
  const location = useLocation()
  if (initializing) return <PageLoader label="Verificando sesión…" />
  if (recoveryMode) return <Navigate to="/restablecer-contrasena" replace />
  // En un equipo autorizado se vuelve al panel de usuarios; si no, al ingreso con correo.
  if (!session) return getDevice() ? <Navigate to="/perfiles" replace /> : <Navigate to="/ingresar" replace state={{ from: location.pathname }} />
  return <Outlet />
}

/**
 * Un administrador que entró con correo en un equipo nuevo: se le ofrece
 * crear su código y activar el panel de usuarios (puede dejarlo para después).
 */
export function RequireDeviceSetup() {
  const { store, can } = useAuth()
  if (store && store.login_kind === 'email' && can('users.manage') && getDevice()?.storeId !== store.store_id && !setupSkipped()) {
    return <Navigate to="/configurar-equipo" replace />
  }
  return <Outlet />
}

/** Exige un establecimiento seleccionado (membresía activa). */
export function RequireStore() {
  const { context, contextLoading, contextError, store, signOut, refreshContext } = useAuth()
  if (contextLoading) return <PageLoader label="Cargando su perfil…" />
  if (contextError) {
    return (
      <div className="mx-auto max-w-md p-6">
        <Alert tone="error" title="No fue posible cargar su perfil">{toUserMessage(contextError)}</Alert>
        <div className="mt-4 flex gap-2">
          <Button onClick={() => void refreshContext()}>Reintentar</Button>
          <Button variant="secondary" onClick={() => void signOut()}>Cerrar sesión</Button>
        </div>
      </div>
    )
  }
  if (!context || context.stores.length === 0) return <Navigate to="/sin-acceso" replace />
  if (!store) return <Navigate to="/seleccionar-establecimiento" replace />
  return <Outlet />
}

/**
 * Oculta contenido sin permiso. IMPORTANTE: es solo experiencia de usuario;
 * la autorización real la aplica PostgreSQL (RLS y funciones RPC).
 */
export function RequirePermission({ need, children }: { need: PermissionRequirement; children?: ReactNode }) {
  const { can } = useAuth()
  if (!can(need)) {
    return (
      <EmptyState
        icon={ShieldAlert}
        title="Acceso restringido"
        description="Usted no tiene permiso para entrar aquí. Si lo necesita, pídaselo al administrador."
      />
    )
  }
  return children ? <>{children}</> : <Outlet />
}

export function Can({ need, children, fallback = null }: { need: PermissionRequirement; children: ReactNode; fallback?: ReactNode }) {
  const { can } = useAuth()
  return <>{can(need) ? children : fallback}</>
}

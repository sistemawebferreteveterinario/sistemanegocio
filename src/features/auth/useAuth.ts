import { useContext } from 'react'
import { AuthContext, type AuthState } from './authContext'
import type { StoreContext } from '@/types/domain'

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider')
  return ctx
}

/** Tienda activa; solo usar dentro de rutas protegidas (RequireStore garantiza que existe). */
export function useStore(): StoreContext {
  const { store } = useAuth()
  if (!store) throw new Error('No hay un establecimiento seleccionado')
  return store
}

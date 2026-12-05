import { createContext } from 'react'
import type { Session } from '@supabase/supabase-js'
import type { MyContext, StoreContext } from '@/types/domain'
import type { PermissionRequirement } from './permissions'

export interface AuthState {
  /** true mientras se determina si hay sesión. */
  initializing: boolean
  session: Session | null
  /** Se recibió un enlace de recuperación de contraseña. */
  recoveryMode: boolean
  context: MyContext | null
  contextLoading: boolean
  contextError: unknown
  store: StoreContext | null
  selectStore: (storeId: string) => void
  can: (req: PermissionRequirement) => boolean
  signOut: (reason?: string) => Promise<void>
  refreshContext: () => Promise<void>
  /** Mensaje mostrado en la pantalla de ingreso tras un cierre automático. */
  signOutReason: string | null
}

export const AuthContext = createContext<AuthState | null>(null)

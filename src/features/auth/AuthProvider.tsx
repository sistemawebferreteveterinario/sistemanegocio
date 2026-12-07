import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getSupabase } from '@/lib/supabase'
import type { StoreContext } from '@/types/domain'
import { fetchMyContext, signOut as doSignOut } from './auth.service'
import { satisfies } from './permissions'
import { getDevice } from './device'
import { AuthContext, type AuthState } from './authContext'
import { contextWithFallback, loadContext } from '@/desktop/contextCache'
import { setOfflineActor } from '@/desktop/offlinePos'
import { endOfflineSession, getOfflineSessionRaw, heldPinFor, onOfflineSessionChange, parseOfflineSession } from '@/desktop/offlineAuth'
import { checkConnection, onConnectionChange } from '@/desktop/connection'
import { isMainWindow } from '@/desktop/platform'
import { AppError } from '@/lib/errors'
import { PinError, pinLogin } from './pin.service'


const storeKey = (userId: string) => `pos.selectedStore.${userId}`

export function AuthProvider({ children }: { children: ReactNode }) {
  const supabase = getSupabase()
  const queryClient = useQueryClient()
  const [session, setSession] = useState<Session | null>(null)
  const [initializing, setInitializing] = useState(true)
  const [recoveryMode, setRecoveryMode] = useState(false)
  const [selection, setSelection] = useState<{ userId: string; storeId: string } | null>(null)
  const [signOutReason, setSignOutReason] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return
      setSession(data.session)
      setInitializing(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === 'PASSWORD_RECOVERY') setRecoveryMode(true)
      if (event === 'SIGNED_OUT') {
        setRecoveryMode(false)
        queryClient.clear()
      }
      setSession(newSession)
      setInitializing(false)
    })
    return () => {
      active = false
      sub.subscription.unsubscribe()
    }
  }, [supabase, queryClient])

  // Sesión abierta sin internet con el código (Fase 6). Una sesión real siempre la reemplaza.
  const offlineRaw = useSyncExternalStore(onOfflineSessionChange, getOfflineSessionRaw, () => null)
  const offlineSession = useMemo(() => (session ? null : parseOfflineSession(offlineRaw)), [session, offlineRaw])
  useEffect(() => { if (session && offlineRaw) endOfflineSession() }, [session, offlineRaw])

  const userId = session?.user.id ?? offlineSession?.user_id ?? null
  const isOffline = !!offlineSession

  const contextQuery = useQuery({
    queryKey: ['my-context', userId, isOffline],
    queryFn: async () => {
      if (!isOffline) return contextWithFallback(userId as string, fetchMyContext)
      const cached = loadContext(userId as string)
      if (!cached) throw new AppError('No hay datos de este usuario en esta computadora.')
      return cached
    },
    enabled: !!userId,
    networkMode: 'always',
    staleTime: 60_000,
    refetchOnWindowFocus: true,
  })

  // Tienda elegida en esta sesión o, si no, la recordada para este usuario.
  const selectedStoreId =
    !userId ? null : selection?.userId === userId ? selection.storeId : window.localStorage.getItem(storeKey(userId))

  const context = contextQuery.data ?? null
  // Quien vende sin internet: la persona con sesión.
  useEffect(() => {
    setOfflineActor(userId && context ? { userId, name: context.profile?.full_name || context.profile?.email || 'Usuario' } : null)
  }, [userId, context])
  const store = useMemo<StoreContext | null>(() => {
    if (!context || context.stores.length === 0) return null
    const chosen = context.stores.find((s) => s.store_id === selectedStoreId)
      // En un equipo autorizado, la tienda del equipo.
      ?? context.stores.find((s) => s.store_id === getDevice()?.storeId)
    if (chosen) return chosen
    return context.stores.length === 1 ? (context.stores[0] ?? null) : null
  }, [context, selectedStoreId])

  const granted = useMemo(() => new Set(store?.permissions ?? []), [store])

  const selectStore = useCallback(
    (storeId: string) => {
      if (!userId) return
      window.localStorage.setItem(storeKey(userId), storeId)
      setSelection({ userId, storeId })
      // Los datos en caché pertenecen a la tienda anterior.
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'my-context' })
    },
    [userId, queryClient],
  )

  const signOut = useCallback(
    async (reason?: string) => {
      setSignOutReason(reason ?? null)
      // Se limpia ANTES de cerrar sesión: limpiar después borraba la consulta que el
      // panel de perfiles ya había iniciado y lo dejaba cargando sin fin.
      queryClient.clear()
      if (getOfflineSessionRaw()) {
        endOfflineSession()
        if (!session) return
      }
      try {
        await doSignOut()
      } catch {
        // Sin internet la sesión ya se quitó de esta computadora; solo falló avisar a la nube
        // (el token de renovación vence solo). No se interrumpe el cambio de usuario.
      } finally {
        setSession(null)
      }
    },
    [queryClient, session],
  )

  // Al volver el internet, la sesión sin internet pasa a sesión real con el mismo código
  // (guardado solo en memoria). Si no se puede (código cambiado, usuario desactivado o el
  // programa se reinició), se cierra y la persona vuelve a entrar con su código.
  useEffect(() => {
    // Solo la ventana principal: las de imprimir no tienen el código y no deben cerrar la sesión.
    if (!offlineSession || !isMainWindow()) return
    let busy = false
    const upgrade = async () => {
      if (busy) return
      busy = true
      const online = (await checkConnection()) === 'online'
      busy = false
      if (!online) return
      const device = getDevice()
      const pin = heldPinFor(offlineSession.member_id)
      if (!device || !pin) {
        void signOut('Volvió el internet. Toque su nombre y escriba su código para seguir.')
        return
      }
      busy = true
      try {
        await pinLogin(device.token, offlineSession.member_id, pin)
        // Lo pedido mientras cambiaba la sesión se vuelve a pedir con la sesión real.
        void queryClient.invalidateQueries()
      } catch (e) {
        if (e instanceof PinError && e.code !== 'NETWORK') void signOut('Volvió el internet, pero su código ya no es válido. Pida ayuda al administrador.')
      } finally {
        busy = false
      }
    }
    void upgrade()
    const off = onConnectionChange((c) => { if (c === 'online') void upgrade() })
    return off
  }, [offlineSession, signOut, queryClient])

  const refreshContext = useCallback(async () => {
    await contextQuery.refetch()
  }, [contextQuery])

  const value = useMemo<AuthState>(
    () => ({
      initializing,
      session,
      userId,
      offlineSession: isOffline,
      recoveryMode,
      context,
      contextLoading: contextQuery.isLoading,
      contextError: contextQuery.error,
      store,
      selectStore,
      can: (req) => satisfies(granted, req),
      signOut,
      refreshContext,
      signOutReason,
    }),
    [initializing, session, userId, isOffline, recoveryMode, context, contextQuery.isLoading, contextQuery.error, store, selectStore, granted, signOut, refreshContext, signOutReason],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

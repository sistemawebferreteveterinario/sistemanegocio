import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getSupabase } from '@/lib/supabase'
import type { StoreContext } from '@/types/domain'
import { fetchMyContext, signOut as doSignOut } from './auth.service'
import { satisfies } from './permissions'
import { getDevice } from './device'
import { AuthContext, type AuthState } from './authContext'
import { contextWithFallback } from '@/desktop/contextCache'
import { setOfflineActor } from '@/desktop/offlinePos'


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

  const userId = session?.user.id ?? null

  const contextQuery = useQuery({
    queryKey: ['my-context', userId],
    queryFn: () => contextWithFallback(userId as string, fetchMyContext),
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
      try {
        await doSignOut()
      } finally {
        setSession(null)
      }
    },
    [queryClient],
  )

  const refreshContext = useCallback(async () => {
    await contextQuery.refetch()
  }, [contextQuery])

  const value = useMemo<AuthState>(
    () => ({
      initializing,
      session,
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
    [initializing, session, recoveryMode, context, contextQuery.isLoading, contextQuery.error, store, selectStore, granted, signOut, refreshContext, signOutReason],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

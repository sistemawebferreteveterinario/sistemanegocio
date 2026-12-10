import { useCallback, useState } from 'react'
import { Outlet, ScrollRestoration } from 'react-router-dom'
import { useAuth } from '@/features/auth/useAuth'
import { useIdleLogout } from '@/features/auth/useIdleLogout'
import { getDevice } from '@/features/auth/device'
import { ScannerProvider } from '@/features/scanner/ScannerProvider'
import { PhoneScanProvider } from '@/features/scanner/PhoneScanner'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'
import { useOfflineSync } from '@/desktop/useOfflineSync'
import { UpdateBanner } from '@/desktop/UpdateBanner'

export function AppLayout() {
  const { store, signOut } = useAuth()
  const [mobileOpen, setMobileOpen] = useState(false)
  const onIdle = useCallback(() => {
    void signOut(getDevice() ? `Se bloqueó tras ${store?.session_idle_minutes ?? 15} minutos sin uso.` : 'Su sesión se cerró por inactividad.')
  }, [signOut, store?.session_idle_minutes])
  useIdleLogout(store?.session_idle_minutes ?? null, onIdle)
  useOfflineSync()

  return (
    <ScannerProvider>
    <PhoneScanProvider>
    <div className="min-h-dvh lg:grid lg:grid-cols-[260px_minmax(0,1fr)] print:block">
      <a href="#contenido" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-brand focus:p-2">Saltar al contenido</a>
      <aside className="hidden bg-ink lg:block print:hidden">
        <div className="sticky top-0 h-dvh">
          <Sidebar />
        </div>
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menú">
          <button type="button" className="absolute inset-0 bg-ink/50" aria-label="Cerrar menú" onClick={() => setMobileOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] shadow-2xl">
            <Sidebar onNavigate={() => setMobileOpen(false)} />
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-col">
        <UpdateBanner />
        <Topbar onOpenMenu={() => setMobileOpen(true)} />
        <main id="contenido" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <Outlet />
          {/* Al volver a una pantalla, regresa a la misma posición (p. ej. la fila del producto). */}
          <ScrollRestoration />
        </main>
      </div>
    </div>
    </PhoneScanProvider>
    </ScannerProvider>
  )
}

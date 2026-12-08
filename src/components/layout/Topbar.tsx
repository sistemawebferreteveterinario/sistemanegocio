import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { ChevronDown, LogOut, Menu, Repeat, UserRound, UsersRound } from 'lucide-react'
import { getDevice, onDeviceChange } from '@/features/auth/device'
import { useAuth } from '@/features/auth/useAuth'
import { initials } from '@/lib/format'
import { ConnectionBadge } from '@/desktop/ConnectionBadge'
import { ScanTopButton } from '@/features/scanner/PhoneScanner'

export function Topbar({ onOpenMenu }: { onOpenMenu: () => void }) {
  const { context, store, signOut, offlineSession } = useAuth()
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const name = context?.profile?.full_name || context?.profile?.email || 'Usuario'
  // En un equipo autorizado, salir = volver al panel para que entre otra persona.
  const hasDevice = useSyncExternalStore(onDeviceChange, () => getDevice()?.storeId === store?.store_id)
  const switchUser = () => { setOpen(false); void signOut() }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <header className="sticky top-0 z-30 print:hidden flex h-14 items-center gap-3 border-b border-line bg-white/90 px-4 backdrop-blur sm:px-6">
      <button type="button" onClick={onOpenMenu} className="-ml-1 rounded-lg p-2 text-graphite hover:bg-mist lg:hidden" aria-label="Abrir menú">
        <Menu className="size-5" />
      </button>
      <p className="min-w-0 flex-1 truncate text-sm font-semibold text-graphite lg:hidden">{store?.store_name}</p>
      <div className="hidden flex-1 lg:block" />
      <ConnectionBadge />
      <ScanTopButton />
      {hasDevice && (
        <button type="button" onClick={switchUser} data-testid="switch-user"
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-white px-3 text-sm font-medium text-graphite hover:bg-mist">
          <UsersRound className="size-4" /> <span className="hidden sm:inline">Cambiar usuario</span>
        </button>
      )}
      <div className="relative" ref={menuRef}>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={open}
          className="flex items-center gap-2 rounded-lg p-1 pr-2 hover:bg-mist"
        >
          <span className="grid size-8 place-items-center rounded-full bg-ink text-xs font-bold text-brand">{initials(name)}</span>
          <span className="hidden text-left leading-tight sm:block">
            <span className="block max-w-40 truncate text-sm font-medium">{name}</span>
            <span className="block text-xs text-gray-500" data-testid={offlineSession ? 'offline-session' : undefined}>{offlineSession ? 'Entró sin internet' : store?.role_name}</span>
          </span>
          <ChevronDown className="size-4 text-gray-400" />
        </button>
        {open && (
          <div role="menu" className="absolute right-0 mt-2 w-56 overflow-hidden rounded-xl border border-line bg-white py-1 shadow-lg">
            <Link role="menuitem" to="/perfil" onClick={() => setOpen(false)} className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-mist">
              <UserRound className="size-4" /> Mi perfil
            </Link>
            {(context?.stores.length ?? 0) > 1 && (
              <Link role="menuitem" to="/seleccionar-establecimiento" onClick={() => setOpen(false)} className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-mist">
                <Repeat className="size-4" /> Cambiar establecimiento
              </Link>
            )}
            {hasDevice ? (
              <button role="menuitem" type="button" onClick={switchUser} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-mist">
                <UsersRound className="size-4" /> Cambiar usuario
              </button>
            ) : (
              <button role="menuitem" type="button" onClick={() => void signOut()} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50">
                <LogOut className="size-4" /> Cerrar sesión
              </button>
            )}
          </div>
        )}
      </div>
    </header>
  )
}

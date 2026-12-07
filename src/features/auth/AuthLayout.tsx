import type { ReactNode } from 'react'
import { Boxes, CloudOff, CreditCard, ShieldCheck } from 'lucide-react'
import { useConnection } from '@/desktop/connection'
import { BrandMark } from '@/components/layout/BrandMark'

export function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  const offline = useConnection() === 'offline'
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <aside className="relative hidden overflow-hidden bg-ink p-10 text-white lg:flex lg:flex-col lg:justify-between">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{ backgroundImage: 'repeating-linear-gradient(-45deg, #F5C400 0 2px, transparent 2px 22px)' }}
        />
        <BrandMark size="lg" />
        <div className="relative max-w-md space-y-6">
          <h2 className="text-3xl font-bold leading-tight">
            Ventas, inventario y créditos <span className="text-brand">bajo control</span>.
          </h2>
          <ul className="space-y-3 text-sm text-white/75">
            <li className="flex gap-3"><Boxes className="size-5 shrink-0 text-brand" /> Existencias reales por libra, quintal, saco o unidad.</li>
            <li className="flex gap-3"><CreditCard className="size-5 shrink-0 text-brand" /> Cuentas por cobrar con abonos y estados de cuenta.</li>
            <li className="flex gap-3"><ShieldCheck className="size-5 shrink-0 text-brand" /> Cada operación queda registrada con su responsable.</li>
          </ul>
        </div>
        <p className="relative text-xs text-white/40">Desarrollado y mantenido por TechWorld Studio</p>
      </aside>
      <main className="flex items-center justify-center bg-mist p-6 sm:p-10">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden"><BrandMark tone="dark" /></div>
          {offline && (
            <p role="status" data-testid="auth-offline" className="mb-6 flex gap-2 rounded-lg bg-amber-100 p-3 text-sm text-amber-900 ring-1 ring-amber-300">
              <CloudOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              Sin internet. Para ingresar con correo y contraseña se necesita conexión.
            </p>
          )}
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-gray-500">{subtitle}</p>}
          <div className="mt-6">{children}</div>
        </div>
      </main>
    </div>
  )
}

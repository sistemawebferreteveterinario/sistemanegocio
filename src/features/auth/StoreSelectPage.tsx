import { Navigate, useNavigate } from 'react-router-dom'
import { Store, ChevronRight } from 'lucide-react'
import { PageLoader } from '@/components/ui/Spinner'
import { AuthLayout } from './AuthLayout'
import { useAuth } from './useAuth'

export function StoreSelectPage() {
  const { context, contextLoading, selectStore, store } = useAuth()
  const navigate = useNavigate()
  if (contextLoading) return <PageLoader />
  if (!context || context.stores.length === 0) return <Navigate to="/sin-acceso" replace />

  return (
    <AuthLayout title="Seleccione el establecimiento" subtitle="Su usuario tiene acceso a varios establecimientos.">
      <ul className="space-y-2">
        {context.stores.map((s) => (
          <li key={s.store_id}>
            <button
              type="button"
              onClick={() => {
                selectStore(s.store_id)
                navigate('/', { replace: true })
              }}
              className="flex w-full items-center gap-3 rounded-xl border border-line bg-white p-4 text-left hover:border-ink"
              aria-current={store?.store_id === s.store_id ? 'true' : undefined}
            >
              <span className="rounded-lg bg-brand p-2 text-ink"><Store className="size-5" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{s.store_name}</span>
                <span className="text-xs text-gray-500">{s.role_name}</span>
              </span>
              <ChevronRight className="size-4 text-gray-400" />
            </button>
          </li>
        ))}
      </ul>
    </AuthLayout>
  )
}

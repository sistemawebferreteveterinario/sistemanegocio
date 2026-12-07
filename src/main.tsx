import { StrictMode, lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { envResult } from '@/lib/env'
import { ConfigErrorScreen } from '@/app/ConfigErrorScreen'
import { PageLoader } from '@/components/ui/Spinner'
import { initDesktop } from '@/desktop/init'

// La app (y el cliente Supabase) solo se cargan si la configuración es válida.
// eslint-disable-next-line react-refresh/only-export-components -- punto de entrada sin exportaciones
const App = lazy(() => import('@/app/App').then((m) => ({ default: m.App })))

void initDesktop()

const root = document.getElementById('root')
if (!root) throw new Error('No se encontró #root')

createRoot(root).render(
  <StrictMode>
    {envResult.ok ? (
      <Suspense fallback={<PageLoader />}>
        <App />
      </Suspense>
    ) : (
      <ConfigErrorScreen errors={envResult.errors} />
    )}
  </StrictMode>,
)

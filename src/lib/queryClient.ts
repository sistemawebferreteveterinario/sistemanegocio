import { isDesktop } from '@/desktop/platform'
import { QueryClient } from '@tanstack/react-query'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (failureCount, error) => {
        const code = (error as { code?: string } | null)?.code
        if (code === '42501' || code === 'PGRST301') return false
        return failureCount < 2
      },
      refetchOnWindowFocus: false,
      // En el programa de escritorio las consultas deben correr aunque no haya red:
      // sin internet responden desde los datos guardados en la computadora.
      networkMode: isDesktop() ? 'always' : 'online',
    },
    mutations: { retry: false, networkMode: isDesktop() ? 'always' : 'online' },
  },
})

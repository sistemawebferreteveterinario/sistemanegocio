import { useCallback, useRef } from 'react'
import {
  useMutation,
  type DefaultError,
  type MutateOptions,
  type UseMutationOptions,
  type UseMutationResult,
} from '@tanstack/react-query'

/**
 * useMutation con candado anti doble clic / doble Enter.
 *
 * `disabled={mutation.isPending}` solo bloquea el botón tras el siguiente render: dos clics
 * en el mismo cuadro llegan a llamar `mutate` dos veces. Aquí un ref síncrono descarta toda
 * llamada mientras otra está en curso. Las operaciones de dinero además llevan `client_op_id`
 * y el servidor las deduplica; este candado evita incluso enviar la segunda.
 */
export function useSafeMutation<TData = unknown, TError = DefaultError, TVariables = void, TContext = unknown>(
  options: UseMutationOptions<TData, TError, TVariables, TContext>,
): UseMutationResult<TData, TError, TVariables, TContext> {
  const busy = useRef(false)
  const userSettled = options.onSettled
  const m = useMutation<TData, TError, TVariables, TContext>({
    ...options,
    onSettled: (...args) => {
      busy.current = false
      return userSettled?.(...args)
    },
  })
  const { mutate: rawMutate, mutateAsync: rawAsync } = m

  const mutate = useCallback(
    (vars: TVariables, opts?: MutateOptions<TData, TError, TVariables, TContext>) => {
      if (busy.current) return
      busy.current = true
      rawMutate(vars, opts)
    },
    [rawMutate],
  )
  const mutateAsync = useCallback(
    (vars: TVariables, opts?: MutateOptions<TData, TError, TVariables, TContext>) => {
      if (busy.current) return Promise.reject(new Error('Operación en curso'))
      busy.current = true
      return rawAsync(vars, opts)
    },
    [rawAsync],
  )
  return { ...m, mutate, mutateAsync } as UseMutationResult<TData, TError, TVariables, TContext>
}

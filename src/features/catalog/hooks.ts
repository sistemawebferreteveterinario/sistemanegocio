import { useQuery } from '@tanstack/react-query'
import { fetchCategories, fetchSupplierOptions, fetchUnits, productThumbUrls } from './catalog.service'

export const catalogKeys = {
  units: (storeId: string) => ['units', storeId] as const,
  categories: (storeId: string) => ['categories', storeId] as const,
  suppliers: (storeId: string) => ['supplier-options', storeId] as const,
  products: (storeId: string) => ['products', storeId] as const,
  product: (storeId: string, id: string) => ['product', storeId, id] as const,
  presentations: (id: string) => ['presentations', id] as const,
  prices: (id: string) => ['price-history', id] as const,
  kardex: (storeId: string) => ['kardex', storeId] as const,
}

export function useUnits(storeId: string) {
  return useQuery({ queryKey: catalogKeys.units(storeId), queryFn: () => fetchUnits(storeId), staleTime: 5 * 60_000 })
}
export function useCategories(storeId: string) {
  return useQuery({ queryKey: catalogKeys.categories(storeId), queryFn: () => fetchCategories(storeId), staleTime: 5 * 60_000 })
}
export function useSupplierOptions(storeId: string, enabled: boolean) {
  return useQuery({ queryKey: catalogKeys.suppliers(storeId), queryFn: () => fetchSupplierOptions(storeId), enabled, staleTime: 5 * 60_000 })
}

/** Miniaturas de los productos visibles (una consulta, guardadas 50 minutos). */
export function useProductThumbs(paths: Array<string | null | undefined>) {
  const list = [...new Set(paths.filter((p): p is string => !!p))].sort()
  const q = useQuery({
    queryKey: ['product-thumbs', list],
    queryFn: () => productThumbUrls(list),
    enabled: list.length > 0,
    staleTime: 50 * 60_000,
    gcTime: 55 * 60_000,
  })
  return q.data ?? {}
}

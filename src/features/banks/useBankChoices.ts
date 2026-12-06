import { useQuery } from '@tanstack/react-query'
import { banksKey, fetchBankChoices } from './banks.service'

export function useBankChoices(storeId: string) {
  return useQuery({ queryKey: [...banksKey(storeId), 'choices'], queryFn: () => fetchBankChoices(storeId), staleTime: 60_000 })
}

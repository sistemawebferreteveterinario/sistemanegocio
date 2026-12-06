import { useEffect } from 'react'
import { Alert } from '@/components/ui/Alert'
import { SelectField } from '@/components/ui/Field'
import { accountsAny, accountsFor, type BankMethod } from './banks.service'
import { useBankChoices } from './useBankChoices'

/**
 * Cuenta bancaria donde entra un cobro con tarjeta o transferencia.
 * Propone la predeterminada (o la única) y avisa si no hay ninguna registrada.
 */
export function BankAccountSelect({ storeId, method, value, onChange, label, anyAccount }: {
  storeId: string; method: BankMethod; value: string; onChange: (id: string) => void; label?: string
  /** Depósitos: cualquier cuenta activa, sin importar qué cobros recibe. */
  anyAccount?: boolean
}) {
  const q = useBankChoices(storeId)
  const { list, preset } = anyAccount ? accountsAny(q.data) : accountsFor(q.data, method)
  // Al cargar o cambiar de medio, propone la cuenta habitual si aún no se eligió una válida.
  useEffect(() => {
    if (!q.data) return
    if (!list.some((a) => a.id === value) && value !== preset) onChange(preset)
  }, [q.data, method, value, preset, list, onChange])

  const what = method === 'card' ? 'tarjeta' : 'transferencia'
  if (q.isLoading) return <p className="text-xs text-gray-500">Cargando cuentas bancarias…</p>
  if (q.error) return <Alert tone="error">No se pudieron cargar las cuentas bancarias.</Alert>
  if (q.data && list.length === 0) {
    return <Alert tone="warning">{anyAccount ? 'No hay cuentas bancarias activas.' : `No hay cuentas bancarias que reciban ${what}.`} El administrador debe registrarla en «Bancos».</Alert>
  }
  return (
    <SelectField label={label ?? `Cuenta donde entra la ${what}`} required value={value} onChange={(e) => onChange(e.target.value)}
      hint={anyAccount ? undefined : 'Este dinero va al banco, no a la caja.'}>
      {!preset && <option value="">Elija la cuenta…</option>}
      {list.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.bank_name}</option>)}
    </SelectField>
  )
}

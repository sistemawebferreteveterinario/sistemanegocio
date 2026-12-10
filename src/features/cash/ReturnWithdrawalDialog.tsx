import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Undo2 } from 'lucide-react'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { TextAreaField } from '@/components/ui/Field'
import { useToast } from '@/components/ui/toastContext'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { toUserMessage } from '@/lib/errors'
import { formatMoney } from '@/lib/format'
import { returnWithdrawal } from './cash.service'

/** Devolver a la caja un retiro hecho por error (solo el administrador). */
export function ReturnWithdrawalDialog({ storeId, movement, currency, onClose }: {
  storeId: string; movement: { id: number; amount: number; description: string | null; employee?: boolean }; currency: string; onClose: () => void
}) {
  const qc = useQueryClient()
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const amount = Math.abs(movement.amount)
  const save = useSafeMutation({
    mutationFn: () => returnWithdrawal(storeId, movement.id, reason.trim()),
    onSuccess: () => {
      void qc.invalidateQueries()
      toast.success(`${formatMoney(amount, currency)} devueltos a la caja.`)
      onClose()
    },
  })
  const submit = () => {
    if (reason.trim().length < 3) return setError('Escriba el motivo.')
    setError(null)
    save.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={save.isPending} title="Devolver a la caja"
      description={`${movement.description ?? 'Dinero sacado'} · ${formatMoney(amount, currency)}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button>
        <Button onClick={submit} loading={save.isPending} icon={<Undo2 className="size-4" />} data-testid="return-confirm">Devolver {formatMoney(amount, currency)}</Button></>}>
      <div className="space-y-4">
        {(error || save.error) && <Alert tone="error">{error ?? toUserMessage(save.error)}</Alert>}
        <ul className="divide-y divide-line rounded-lg border border-line text-sm">
          <li className="px-3 py-2">Entran <b>{formatMoney(amount, currency)}</b> a la caja abierta.</li>
          {movement.employee && <li className="px-3 py-2">Al empleado se le quita este adelanto: ya no se le descuenta en su pago.</li>}
          <li className="px-3 py-2">El retiro queda en el historial como <b>Devuelto</b> y ya no cuenta como dinero sacado.</li>
        </ul>
        <TextAreaField label="Motivo" required value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Ej.: se registró por error" data-testid="return-reason" />
      </div>
    </Dialog>
  )
}

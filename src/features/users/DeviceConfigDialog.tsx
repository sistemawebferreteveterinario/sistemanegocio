import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Dialog } from '@/components/ui/Dialog'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { SelectField, TextField } from '@/components/ui/Field'
import { Spinner } from '@/components/ui/Spinner'
import { useToast } from '@/components/ui/toastContext'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { toUserMessage } from '@/lib/errors'
import { configureDevice, fetchDeviceSetupData, seriesProblem, type DeviceRow } from './users.service'

/** Nombre, caja asignada y serie de factura de un equipo (para vender sin internet). */
export function DeviceConfigDialog({ storeId, device, onClose, onSaved }: {
  storeId: string; device: DeviceRow; onClose: () => void; onSaved: () => void
}) {
  const toast = useToast()
  const [name, setName] = useState(device.name)
  const [registerId, setRegisterId] = useState(device.register_id ?? '')
  const [series, setSeries] = useState(device.invoice_series ?? '')
  const data = useQuery({ queryKey: ['device-setup-data', storeId], queryFn: () => fetchDeviceSetupData(storeId) })
  const problem = seriesProblem(series, data.data?.invoicePrefix ?? null)
  const nameProblem = name.trim().length === 0 ? 'Escriba el nombre del equipo.' : name.trim().length > 60 ? 'Máximo 60 caracteres.' : null

  const save = useSafeMutation({
    mutationFn: () => configureDevice(storeId, device.id, { name, registerId: registerId || null, series }),
    onSuccess: () => { toast.success('Equipo configurado.'); onSaved() },
    onError: (e) => toast.error(toUserMessage(e)),
  })

  return (
    <Dialog open onClose={onClose} busy={save.isPending} title="Configurar equipo"
      description="Cada computadora de caja usa su propia serie de factura. Así, aunque vendan sin internet al mismo tiempo, los números nunca se repiten."
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={save.isPending}>Cancelar</Button>
        <Button onClick={() => save.mutate()} loading={save.isPending} disabled={!!problem || !!nameProblem || data.isLoading} data-testid="device-config-save">Guardar</Button>
      </>}>
      {data.isLoading ? <Spinner /> : data.error ? <Alert tone="error">{toUserMessage(data.error)}</Alert> : (
        <div className="space-y-4">
          <TextField label="Nombre del equipo" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} error={nameProblem ?? undefined} required />
          <SelectField label="Caja de este equipo" value={registerId} onChange={(e) => setRegisterId(e.target.value)} data-testid="device-config-register"
            hint="La caja que se abrirá en esta computadora cuando no haya internet.">
            <option value="">Sin asignar</option>
            {data.data?.registers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </SelectField>
          <TextField label="Serie de factura" value={series} onChange={(e) => setSeries(e.target.value.toUpperCase())} maxLength={6}
            placeholder="F1" error={problem ?? undefined} data-testid="device-config-series"
            hint={`Ej.: F1, F2, F3 (una por computadora). Las ventas en línea usan «${data.data?.invoicePrefix ?? ''}». Si la serie ya tiene facturas, no se puede cambiar.`} />
        </div>
      )}
    </Dialog>
  )
}

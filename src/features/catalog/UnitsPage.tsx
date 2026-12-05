import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { Lock, Pencil, Plus, Ruler, Save } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { Dialog } from '@/components/ui/Dialog'
import { SelectField, TextField } from '@/components/ui/Field'
import { Table, TableWrap, Td, Th, Tr } from '@/components/ui/Table'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { formatQty } from '@/lib/format'
import { parseDecimal } from '@/lib/numbers'
import { createUnit, updateUnit, type UnitInput, type UnitRow } from './catalog.service'
import { catalogKeys, useUnits } from './hooks'
import { CatalogTabs } from './CatalogTabs'

export function UnitsPage() {
  const store = useStore()
  const { can } = useAuth()
  const units = useUnits(store.store_id)
  const [editing, setEditing] = useState<{ unit: UnitRow | null } | null>(null)
  const canManage = can('units.manage')
  const byId = new Map((units.data ?? []).map((u) => [u.id, u]))

  return (
    <>
      <PageHeader
        title="Catálogo"
        description="Las equivalencias definen cómo se convierte el inventario entre unidades (p. ej. 1 quintal = 100 libras)."
        actions={canManage && <Button icon={<Plus className="size-4" />} onClick={() => setEditing({ unit: null })}>Nueva unidad</Button>}
      />
      <CatalogTabs />
      <Card>
        <CardHeader
          title="Unidades de medida"
          description="Las unidades del sistema no se pueden modificar. Una equivalencia en uso por productos tampoco: cree una unidad nueva."
        />
        {units.isLoading ? (
          <div className="p-6"><Spinner /></div>
        ) : units.error ? (
          <div className="p-4"><Alert tone="error">{toUserMessage(units.error)}</Alert></div>
        ) : (units.data?.length ?? 0) === 0 ? (
          <EmptyState icon={Ruler} title="No hay unidades registradas" />
        ) : (
          <TableWrap>
            <Table>
              <thead>
                <tr><Th>Unidad</Th><Th>Equivalencia</Th><Th>Fracciones</Th><Th>Estado</Th><Th className="text-right">Acciones</Th></tr>
              </thead>
              <tbody>
                {units.data?.map((u) => {
                  const ref = u.ref_unit_id ? byId.get(u.ref_unit_id) : undefined
                  return (
                    <Tr key={u.id}>
                      <Td>
                        <p className="font-medium">{u.name} <span className="text-gray-500">({u.symbol})</span></p>
                        {u.is_system && <Badge className="mt-1"><Lock className="size-3" /> Sistema</Badge>}
                      </Td>
                      <Td className="tabular">
                        {ref ? <>1 {u.symbol} = {formatQty(u.ref_factor, 6)} {ref.symbol}</> : <span className="text-gray-400">Unidad independiente</span>}
                      </Td>
                      <Td>{u.allows_fraction ? <Badge tone="success">Sí</Badge> : <Badge>No</Badge>}</Td>
                      <Td>{u.active ? <Badge tone="success">Activa</Badge> : <Badge tone="danger">Inactiva</Badge>}</Td>
                      <Td className="text-right">
                        {canManage && !u.is_system && (
                          <Button size="sm" variant="secondary" icon={<Pencil className="size-3.5" />} onClick={() => setEditing({ unit: u })}>Editar</Button>
                        )}
                      </Td>
                    </Tr>
                  )
                })}
              </tbody>
            </Table>
          </TableWrap>
        )}
      </Card>
      {editing && units.data && (
        <UnitDialog key={editing.unit?.id ?? 'new'} unit={editing.unit} units={units.data} storeId={store.store_id} onClose={() => setEditing(null)} />
      )}
    </>
  )
}

function UnitDialog({ unit, units, storeId, onClose }: { unit: UnitRow | null; units: UnitRow[]; storeId: string; onClose: () => void }) {
  const toast = useToast()
  const qc = useQueryClient()
  const [name, setName] = useState(unit?.name ?? '')
  const [symbol, setSymbol] = useState(unit?.symbol ?? '')
  const [fraction, setFraction] = useState(unit?.allows_fraction ?? false)
  const [refUnit, setRefUnit] = useState(unit?.ref_unit_id ?? '')
  const [factor, setFactor] = useState(unit?.ref_factor != null ? String(unit.ref_factor) : '')
  const [active, setActive] = useState(unit?.active ?? true)
  const [error, setError] = useState<string | null>(null)

  // No ofrecer como referencia unidades que dependen de esta (evita ciclos; la BD también lo valida).
  const candidates = units.filter((u) => u.id !== unit?.id && u.active && !(unit && dependsOn(units, u.id, unit.id)))
  const ref = units.find((u) => u.id === refUnit)

  const save = useSafeMutation({
    mutationFn: (input: UnitInput) => (unit ? updateUnit(unit.id, input) : createUnit(storeId, input)),
    onSuccess: () => {
      toast.success(unit ? 'Unidad actualizada.' : 'Unidad creada.')
      void qc.invalidateQueries({ queryKey: catalogKeys.units(storeId) })
      onClose()
    },
  })

  const submit = () => {
    const f = parseDecimal(factor)
    if (name.trim().length < 1 || name.trim().length > 40) return setError('Indique un nombre (máx. 40 caracteres).')
    if (symbol.trim().length < 1 || symbol.trim().length > 12) return setError('Indique un símbolo (máx. 12 caracteres).')
    if (refUnit && (f === null || Number.isNaN(f) || f <= 0)) return setError('La equivalencia debe ser un número mayor que cero.')
    setError(null)
    save.mutate({
      name: name.trim(),
      symbol: symbol.trim(),
      allows_fraction: fraction,
      ref_unit_id: refUnit || null,
      ref_factor: refUnit ? f : null,
      active,
    })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      busy={save.isPending}
      title={unit ? `Editar ${unit.name}` : 'Nueva unidad'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={submit} loading={save.isPending} icon={<Save className="size-4" />}>Guardar</Button>
        </>
      }
    >
      <div className="space-y-4">
        {(error || save.error) && <Alert tone="error">{error ?? toUserMessage(save.error)}</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Nombre" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Arroba" maxLength={40} autoFocus />
          <TextField label="Símbolo" required value={symbol} onChange={(e) => setSymbol(e.target.value)} placeholder="@" maxLength={12} />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-ink" checked={fraction} onChange={(e) => setFraction(e.target.checked)} />
          Permite cantidades fraccionadas (p. ej. 2.5)
        </label>
        <fieldset className="space-y-3 rounded-lg border border-line p-3">
          <legend className="px-1 text-sm font-medium text-graphite">Equivalencia (opcional)</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <TextField label={`1 ${symbol || 'unidad'} equivale a`} inputMode="decimal" value={factor} onChange={(e) => setFactor(e.target.value)} disabled={!refUnit} placeholder="25" />
            <SelectField label="Unidad de referencia" value={refUnit} onChange={(e) => setRefUnit(e.target.value)}>
              <option value="">— Sin equivalencia —</option>
              {candidates.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.symbol})</option>)}
            </SelectField>
          </div>
          <p className="text-xs text-gray-500">
            {ref && parseDecimal(factor) ? <>1 {symbol || 'unidad'} = {factor} {ref.symbol}. </> : null}
            Sin equivalencia (p. ej. «saco»), el contenido se define en cada producto, porque un saco de 50 lb no es igual a uno de 40 lb.
          </p>
        </fieldset>
        {unit && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-ink" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Unidad activa
          </label>
        )}
      </div>
    </Dialog>
  )
}

/** ¿La unidad `id` depende (directa o indirectamente) de `target`? */
function dependsOn(units: UnitRow[], id: string, target: string): boolean {
  const map = new Map(units.map((u) => [u.id, u]))
  let cur = map.get(id)
  for (let i = 0; cur && i < 20; i++) {
    if (cur.ref_unit_id === target) return true
    cur = cur.ref_unit_id ? map.get(cur.ref_unit_id) : undefined
  }
  return false
}

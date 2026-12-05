import { useDeferredValue, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { Building2, Pencil, Plus, Save, Search } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { Dialog } from '@/components/ui/Dialog'
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field'
import { Table, TableWrap, Td, Th, Tr } from '@/components/ui/Table'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { fetchSuppliers, saveSupplier, type Supplier } from './purchases.service'

export function SuppliersPage() {
  const store = useStore()
  const { can } = useAuth()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active')
  const [editing, setEditing] = useState<Supplier | 'new' | null>(null)
  const deferred = useDeferredValue(search)
  const list = useQuery({ queryKey: ['suppliers', store.store_id, deferred, status], queryFn: () => fetchSuppliers(store.store_id, deferred, status) })
  const canManage = can('suppliers.manage')

  return (
    <>
      <PageHeader title="Proveedores" description="Empresas y personas a quienes se compra mercadería."
        actions={canManage && <Button icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>Nuevo proveedor</Button>} />
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-2">
        <div className="relative">
          <TextField label="Buscar" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Nombre, RUC, contacto o teléfono" className="pl-9" />
          <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-gray-400" aria-hidden="true" />
        </div>
        <SelectField label="Estado" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="active">Activos</option><option value="inactive">Inactivos</option><option value="all">Todos</option>
        </SelectField>
      </Card>
      <Card>
        {list.isLoading ? <Spinner className="m-6" /> : list.error ? <Alert tone="error" className="m-4">{toUserMessage(list.error)}</Alert> : !list.data?.length ? (
          <EmptyState icon={Building2} title="Sin proveedores" description={search ? 'No hay coincidencias.' : 'Registre a sus proveedores para asociarlos a las compras.'} />
        ) : (
          <TableWrap>
            <Table>
              <thead><tr><Th>Proveedor</Th><Th>Contacto</Th><Th>Teléfono</Th><Th>Correo</Th><Th>Estado</Th><Th className="text-right">Acciones</Th></tr></thead>
              <tbody>
                {list.data.map((s) => (
                  <Tr key={s.id}>
                    <Td><span className="font-medium">{s.name}</span>{s.tax_id && <span className="block text-xs text-gray-500">RUC {s.tax_id}</span>}</Td>
                    <Td>{s.contact_name ?? '—'}</Td>
                    <Td className="whitespace-nowrap">{s.phone ?? '—'}</Td>
                    <Td>{s.email ?? '—'}</Td>
                    <Td>{s.active ? <Badge tone="success">Activo</Badge> : <Badge>Inactivo</Badge>}</Td>
                    <Td className="whitespace-nowrap text-right">
                      {can('purchases.view') && <Link to={`/compras?proveedor=${s.id}`} className="mr-2 text-sm font-medium hover:underline">Compras</Link>}
                      {canManage && <Button size="sm" variant="ghost" aria-label={`Editar ${s.name}`} icon={<Pencil className="size-4" />} onClick={() => setEditing(s)} />}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </TableWrap>
        )}
      </Card>
      {editing && <SupplierDialog storeId={store.store_id} supplier={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  )
}

export function SupplierDialog({ storeId, supplier, onClose, onSaved }: { storeId: string; supplier: Supplier | null; onClose: () => void; onSaved?: (id: string, name: string) => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [f, setF] = useState({
    name: supplier?.name ?? '', tax_id: supplier?.tax_id ?? '', contact_name: supplier?.contact_name ?? '', phone: supplier?.phone ?? '',
    email: supplier?.email ?? '', address: supplier?.address ?? '', notes: supplier?.notes ?? '', active: supplier?.active ?? true,
  })
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  const save = useSafeMutation({
    mutationFn: () => saveSupplier(storeId, supplier?.id ?? null, f),
    onSuccess: (id) => {
      toast.success(supplier ? 'Proveedor actualizado.' : 'Proveedor registrado.')
      void qc.invalidateQueries({ queryKey: ['suppliers', storeId] })
      void qc.invalidateQueries({ queryKey: ['supplier-options', storeId] })
      onSaved?.(id, f.name.trim())
      onClose()
    },
  })
  const submit = () => {
    if (f.name.trim().length < 2) return setError('Escriba el nombre del proveedor.')
    if (f.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) return setError('Correo no válido.')
    setError(null)
    save.mutate()
  }
  return (
    <Dialog open onClose={onClose} busy={save.isPending} size="lg" title={supplier ? 'Editar proveedor' : 'Nuevo proveedor'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancelar</Button><Button onClick={submit} loading={save.isPending} icon={<Save className="size-4" />}>Guardar</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {(error || save.error) && <Alert tone="error" className="sm:col-span-2">{error ?? toUserMessage(save.error)}</Alert>}
        <TextField label="Nombre" required value={f.name} onChange={set('name')} maxLength={120} containerClassName="sm:col-span-2" autoFocus />
        <TextField label="RUC" value={f.tax_id} onChange={set('tax_id')} maxLength={40} />
        <TextField label="Persona de contacto" value={f.contact_name} onChange={set('contact_name')} maxLength={120} />
        <TextField label="Teléfono" value={f.phone} onChange={set('phone')} maxLength={40} inputMode="tel" />
        <TextField label="Correo" type="email" value={f.email} onChange={set('email')} maxLength={120} />
        <TextField label="Dirección" value={f.address} onChange={set('address')} maxLength={300} containerClassName="sm:col-span-2" />
        <TextAreaField label="Notas" value={f.notes} onChange={set('notes')} maxLength={1000} containerClassName="sm:col-span-2" />
        {supplier && (
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="size-4 accent-ink" checked={f.active} onChange={(e) => setF((x) => ({ ...x, active: e.target.checked }))} />
            Proveedor activo
          </label>
        )}
      </div>
    </Dialog>
  )
}

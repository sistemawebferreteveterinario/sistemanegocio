import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSafeMutation } from '@/lib/useSafeMutation'
import { CornerDownRight, FolderTree, Pencil, Plus, Save } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Card, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { Alert } from '@/components/ui/Alert'
import { Spinner } from '@/components/ui/Spinner'
import { EmptyState } from '@/components/ui/EmptyState'
import { Dialog } from '@/components/ui/Dialog'
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field'
import { useToast } from '@/components/ui/toastContext'
import { useAuth, useStore } from '@/features/auth/useAuth'
import { toUserMessage } from '@/lib/errors'
import { createCategory, updateCategory, type CategoryInput, type CategoryRow } from './catalog.service'
import { catalogKeys, useCategories } from './hooks'
import { CatalogTabs } from './CatalogTabs'

type Editing = { category: CategoryRow | null; parentId: string | null }

export function CategoriesPage() {
  const store = useStore()
  const { can } = useAuth()
  const categories = useCategories(store.store_id)
  const [editing, setEditing] = useState<Editing | null>(null)
  const canManage = can('products.manage')
  const rows = categories.data ?? []
  const parents = rows.filter((c) => !c.parent_id)

  return (
    <>
      <PageHeader
        title="Catálogo"
        description="Organice los productos en categorías y subcategorías (dos niveles)."
        actions={canManage && <Button icon={<Plus className="size-4" />} onClick={() => setEditing({ category: null, parentId: null })}>Nueva categoría</Button>}
      />
      <CatalogTabs />
      <Card>
        <CardHeader title="Categorías" description="Desactivar una categoría no afecta a los productos ya registrados." />
        {categories.isLoading ? (
          <div className="p-6"><Spinner /></div>
        ) : categories.error ? (
          <div className="p-4"><Alert tone="error">{toUserMessage(categories.error)}</Alert></div>
        ) : parents.length === 0 ? (
          <EmptyState icon={FolderTree} title="No hay categorías" />
        ) : (
          <ul className="divide-y divide-line">
            {parents.map((p) => (
              <li key={p.id}>
                <Row c={p} canManage={canManage} onEdit={() => setEditing({ category: p, parentId: null })}
                  onAddChild={() => setEditing({ category: null, parentId: p.id })} />
                {rows.filter((c) => c.parent_id === p.id).map((c) => (
                  <Row key={c.id} c={c} child canManage={canManage} onEdit={() => setEditing({ category: c, parentId: c.parent_id })} />
                ))}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {editing && (
        <CategoryDialog
          key={editing.category?.id ?? `new-${editing.parentId ?? 'root'}`}
          editing={editing}
          parents={parents}
          hasChildren={!!editing.category && rows.some((c) => c.parent_id === editing.category?.id)}
          storeId={store.store_id}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
}

function Row({ c, child, canManage, onEdit, onAddChild }: { c: CategoryRow; child?: boolean; canManage: boolean; onEdit: () => void; onAddChild?: () => void }) {
  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 py-3 pr-5 ${child ? 'pl-10 bg-mist/30' : 'pl-5'}`}>
      <div className="flex min-w-0 items-center gap-2">
        {child && <CornerDownRight className="size-4 shrink-0 text-gray-400" aria-hidden="true" />}
        <div className="min-w-0">
          <p className={`truncate ${child ? '' : 'font-medium'}`}>{c.name} {!c.active && <Badge tone="danger">Inactiva</Badge>}</p>
          {c.description && <p className="truncate text-xs text-gray-500">{c.description}</p>}
        </div>
      </div>
      {canManage && (
        <div className="flex gap-2">
          {onAddChild && <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={onAddChild}>Subcategoría</Button>}
          <Button size="sm" variant="secondary" icon={<Pencil className="size-3.5" />} onClick={onEdit}>Editar</Button>
        </div>
      )}
    </div>
  )
}

function CategoryDialog({ editing, parents, hasChildren, storeId, onClose }: { editing: Editing; parents: CategoryRow[]; hasChildren: boolean; storeId: string; onClose: () => void }) {
  const toast = useToast()
  const qc = useQueryClient()
  const { category } = editing
  const [name, setName] = useState(category?.name ?? '')
  const [description, setDescription] = useState(category?.description ?? '')
  const [parentId, setParentId] = useState(editing.parentId ?? '')
  const [active, setActive] = useState(category?.active ?? true)
  const [error, setError] = useState<string | null>(null)

  const save = useSafeMutation({
    mutationFn: (input: CategoryInput) => (category ? updateCategory(category.id, input) : createCategory(storeId, input)),
    onSuccess: () => {
      toast.success(category ? 'Categoría actualizada.' : 'Categoría creada.')
      void qc.invalidateQueries({ queryKey: catalogKeys.categories(storeId) })
      void qc.invalidateQueries({ queryKey: catalogKeys.products(storeId) })
      onClose()
    },
  })

  const submit = () => {
    if (name.trim().length < 2 || name.trim().length > 80) return setError('El nombre debe tener entre 2 y 80 caracteres.')
    setError(null)
    save.mutate({ name: name.trim(), description: description.trim() || null, parent_id: parentId || null, active })
  }

  return (
    <Dialog
      open
      onClose={onClose}
      busy={save.isPending}
      title={category ? `Editar ${category.name}` : parentId ? 'Nueva subcategoría' : 'Nueva categoría'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={submit} loading={save.isPending} icon={<Save className="size-4" />}>Guardar</Button>
        </>
      }
    >
      <div className="space-y-4">
        {(error || save.error) && <Alert tone="error">{error ?? toUserMessage(save.error)}</Alert>}
        <TextField label="Nombre" required value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />
        <SelectField
          label="Pertenece a"
          value={parentId}
          onChange={(e) => setParentId(e.target.value)}
          disabled={hasChildren}
          hint={hasChildren ? 'Tiene subcategorías, por eso debe seguir siendo categoría principal.' : undefined}
        >
          <option value="">— Categoría principal —</option>
          {parents.filter((p) => p.id !== category?.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </SelectField>
        <TextAreaField label="Descripción" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} />
        {category && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-ink" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Categoría activa
          </label>
        )}
      </div>
    </Dialog>
  )
}

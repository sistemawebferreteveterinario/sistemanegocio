import { NavLink } from 'react-router-dom'
import { FolderTree, Package, Ruler } from 'lucide-react'
import { cn } from '@/lib/cn'

const TABS = [
  { to: '/productos', label: 'Productos', icon: Package, end: true },
  { to: '/productos/categorias', label: 'Categorías', icon: FolderTree, end: false },
  { to: '/productos/unidades', label: 'Unidades y equivalencias', icon: Ruler, end: false },
]

export function CatalogTabs() {
  return (
    <nav aria-label="Secciones del catálogo" className="mb-4 flex max-w-full overflow-x-auto">
      <div className="inline-flex rounded-lg border border-line bg-white p-1">
        {TABS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn('inline-flex items-center gap-2 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium', isActive ? 'bg-ink text-white' : 'text-graphite hover:bg-mist')
            }
          >
            <Icon className="size-4" /> {label}
          </NavLink>
        ))}
      </div>
    </nav>
  )
}

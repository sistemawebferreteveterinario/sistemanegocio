import { cn } from '@/lib/cn'

/** Marca del sistema. El nombre comercial real se muestra desde la configuración de la tienda. */
export function BrandMark({ size = 'md', tone = 'light', subtitle }: { size?: 'md' | 'lg'; tone?: 'light' | 'dark'; subtitle?: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className={cn('grid place-items-center rounded-xl bg-brand font-black text-ink', size === 'lg' ? 'size-11 text-lg' : 'size-9 text-sm')}>
        POS
      </span>
      <span className="min-w-0 leading-tight">
        <span className={cn('block truncate font-bold', size === 'lg' ? 'text-lg' : 'text-sm', tone === 'light' ? 'text-white' : 'text-ink')}>
          {subtitle ?? 'Sistema Comercial'}
        </span>
        <span className={cn('block text-[11px] uppercase tracking-[0.14em]', tone === 'light' ? 'text-brand' : 'text-graphite')}>
          Ferretería veterinaria
        </span>
      </span>
    </div>
  )
}

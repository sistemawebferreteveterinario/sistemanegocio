import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Printer, RefreshCw, Save } from 'lucide-react'
import { Card, CardHeader } from '@/components/ui/Card'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import { SelectField } from '@/components/ui/Field'
import { useToast } from '@/components/ui/toastContext'
import { useStore } from '@/features/auth/useAuth'
import { getAutoPrint, setAutoPrint } from '@/features/pos/autoPrint'
import { toUserMessage } from '@/lib/errors'
import { PAPERS, type LogoMode, type PaperKey } from './escpos'
import { forgetLogo, getPrinterSettings, listPrinters, printTestPage, savePrinterSettings, type PrinterSettings } from './directPrint'

const Check = ({ checked, onChange, children, hint, testId }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode; hint?: string; testId?: string }) => (
  <label className="flex cursor-pointer items-start gap-2.5 text-sm">
    <input type="checkbox" className="mt-0.5 size-4 accent-ink" checked={checked} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
    <span><span className="font-medium text-ink">{children}</span>{hint && <span className="block text-gray-500">{hint}</span>}</span>
  </label>
)

/** Impresora de tickets de ESTA computadora (impresión directa ESC/POS). */
export function PrinterSettingsCard() {
  const store = useStore()
  const toast = useToast()
  const [set, setSet] = useState<PrinterSettings>(getPrinterSettings)
  const [auto, setAuto] = useState(getAutoPrint)
  const [testing, setTesting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const printers = useQuery({ queryKey: ['printers'], queryFn: listPrinters, staleTime: 0 })
  const upd = (p: Partial<PrinterSettings>) => setSet((s) => ({ ...s, ...p }))
  const saved = getPrinterSettings()
  const dirty = JSON.stringify(saved) !== JSON.stringify(set)
  const missing = !!set.printer && printers.isSuccess && !printers.data.some((p) => p.name === set.printer)

  const save = () => {
    if (saved.paper !== set.paper) forgetLogo()
    savePrinterSettings(set)
    toast.success(set.printer ? 'Impresora guardada para este equipo.' : 'Impresión directa desactivada en este equipo.')
  }
  const test = async () => {
    setError(null); setTesting(true)
    try {
      // El logo se prepara con internet; sin internet se usa el guardado (si hay).
      let logo: { logo_path: string | null; logoUrl: string | null } = { logo_path: null, logoUrl: null }
      try {
        const { fetchTicketStore } = await import('@/features/sales/sales.service')
        const st = await fetchTicketStore(store.store_id)
        logo = { logo_path: st.logo_path, logoUrl: st.logoUrl }
      } catch { /* sin internet */ }
      if (saved.paper !== set.paper) forgetLogo()
      await printTestPage(set, { id: store.store_id, name: store.store_name, ...logo })
      toast.success('Prueba enviada. Revise que la línea de números llene un renglón y que se vean los acentos.')
    } catch (e) {
      setError(toUserMessage(e))
    } finally { setTesting(false) }
  }

  return (
    <Card className="mt-6" data-testid="printer-settings">
      <CardHeader title="Impresora de tickets" description="Imprime directo, sin el cuadro de Windows. Se configura en cada computadora de caja." />
      <div className="space-y-5 px-5 pb-5">
        {printers.error && <Alert tone="error">{toUserMessage(printers.error)}</Alert>}
        {error && <Alert tone="error" title="No se pudo imprimir">{error} Revise que la impresora esté encendida, con papel y conectada.</Alert>}
        {missing && <Alert tone="warning">La impresora «{set.printer}» ya no aparece en Windows. Elija otra.</Alert>}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex items-end gap-2">
            <SelectField label="Impresora" value={set.printer} onChange={(e) => upd({ printer: e.target.value })} containerClassName="min-w-0 flex-1" data-testid="printer-select">
              <option value="">— No imprimir directo (usar el cuadro de Windows) —</option>
              {printers.data?.map((p) => <option key={p.name} value={p.name}>{p.name}{p.is_default ? ' (predeterminada)' : ''}</option>)}
              {missing && <option value={set.printer}>{set.printer} (no encontrada)</option>}
            </SelectField>
            <Button variant="secondary" aria-label="Volver a buscar impresoras" icon={<RefreshCw className="size-4" />} onClick={() => void printers.refetch()} loading={printers.isFetching} />
          </div>
          <SelectField label="Papel" value={set.paper} onChange={(e) => upd({ paper: e.target.value as PaperKey })} data-testid="paper-select">
            {(Object.keys(PAPERS) as PaperKey[]).map((k) => <option key={k} value={k}>{PAPERS[k].label}</option>)}
          </SelectField>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Check checked={set.logo} onChange={(v) => upd({ logo: v })} hint="El de Configuración → Datos del negocio (si está activado «Imprimir el logo»).">Imprimir el logo</Check>
          {set.logo && (
            <SelectField label="Forma de imprimir el logo" value={set.logoMode} onChange={(e) => upd({ logoMode: e.target.value as LogoMode })} data-testid="logo-mode"
              hint="Si en la prueba el logo sale como letras o símbolos, cambie esta opción y vuelva a probar.">
              <option value="columns">Compatible (recomendada, sirve en casi todas)</option>
              <option value="raster">Rápida (impresoras Epson y similares)</option>
            </SelectField>
          )}
          <Check checked={set.accents} onChange={(v) => upd({ accents: v })} hint="Si en la prueba salen símbolos raros en lugar de á, é, ñ, desactívelo.">Acentos y ñ</Check>
          <Check checked={set.drawer} onChange={(v) => upd({ drawer: v })} hint="Solo si la gaveta está conectada a la impresora. Se abre al cobrar en efectivo." testId="drawer-check">Abrir la gaveta de dinero</Check>
          <Check checked={auto} onChange={(v) => { setAutoPrint(v); setAuto(v) }} hint="Al cobrar, el ticket sale solo." testId="auto-print-settings">Imprimir el ticket automáticamente</Check>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button icon={<Save className="size-4" />} onClick={save} disabled={!dirty} data-testid="printer-save">Guardar</Button>
          <Button variant="secondary" icon={<Printer className="size-4" />} onClick={() => void test()} loading={testing} disabled={!set.printer} data-testid="printer-test">Imprimir prueba</Button>
        </div>
        <p className="text-xs text-gray-500">
          Funciona con impresoras térmicas compatibles ESC/POS (Epson, Xprinter, Bixolon, 3nStar y similares) instaladas en Windows.
          Si la impresora falla, el ticket se abre para imprimir con el cuadro de Windows, como antes.
        </p>
      </div>
    </Card>
  )
}

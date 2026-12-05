import { Alert } from '@/components/ui/Alert'
import { BrandMark } from '@/components/layout/BrandMark'

/** Se muestra si faltan variables de entorno: nunca se inventan credenciales. */
export function ConfigErrorScreen({ errors }: { errors: string[] }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-mist p-6">
      <div className="w-full max-w-lg space-y-5">
        <BrandMark tone="dark" />
        <Alert tone="error" title="Configuración incompleta">
          <p>La aplicación no puede conectarse a Supabase. Revise el archivo <code>.env.local</code> (o las variables del hosting):</p>
          <ul className="mt-2 list-disc pl-5 font-mono text-xs">
            {errors.map((e) => <li key={e}>{e}</li>)}
          </ul>
          <p className="mt-2">Consulte <code>.env.example</code> y <code>docs/CONFIGURACION.md</code>.</p>
        </Alert>
      </div>
    </div>
  )
}

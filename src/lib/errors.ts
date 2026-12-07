/** Error de aplicación con un mensaje seguro para mostrar al usuario. */
export class AppError extends Error {
  readonly code: string | undefined
  constructor(message: string, code?: string) {
    super(message)
    this.name = 'AppError'
    this.code = code
  }
}

interface PgLikeError {
  code?: string
  message?: string
  hint?: string | null
  details?: string | null
  status?: number
  name?: string
}

const GENERIC = 'Ocurrió un error inesperado. Intente nuevamente.'

/** Mensajes en español escritos por nuestras funciones SQL (RAISE EXCEPTION). */
function isOwnDbMessage(msg: string): boolean {
  return !/violates|duplicate key|syntax|relation|column|function|permission denied|null value|invalid input|JWT|schema/i.test(msg)
}

/**
 * Traduce errores de Supabase/PostgREST/Auth a mensajes claros sin exponer
 * detalles internos (nombres de tablas, SQL, trazas).
 */
export function toUserMessage(error: unknown): string {
  if (error instanceof AppError) return error.message
  if (!error || typeof error !== 'object') return GENERIC
  const e = error as PgLikeError
  const msg = e.message ?? ''

  if (e.name === 'AuthApiError' || e.name === 'AuthWeakPasswordError' || e.name === 'AuthRetryableFetchError') {
    if (/invalid login credentials/i.test(msg)) return 'Correo o contraseña incorrectos.'
    if (/email not confirmed/i.test(msg)) return 'Debe confirmar su correo antes de ingresar.'
    if (/rate limit|too many/i.test(msg)) return 'Demasiados intentos. Espere unos minutos e intente de nuevo.'
    if (/password should be|weak/i.test(msg)) return 'La contraseña no cumple los requisitos de seguridad.'
    if (/same password|different from the old/i.test(msg)) return 'La nueva contraseña debe ser diferente a la anterior.'
    if (/expired|invalid.*(token|otp|link)/i.test(msg)) return 'El enlace expiró o no es válido. Solicite uno nuevo.'
    if (/fetch/i.test(msg)) return 'No hay conexión con el servidor. Verifique su internet.'
    return 'No fue posible completar la autenticación.'
  }

  switch (e.code) {
    case '42501':
      return msg && isOwnDbMessage(msg) ? msg : 'No tiene permiso para realizar esta operación.'
    case '23505':
      if (msg && isOwnDbMessage(msg)) return msg
      return 'Ya existe un registro con esos datos (código, nombre o identificador repetido).'
    case '23503':
      return msg && isOwnDbMessage(msg) ? msg : 'El registro hace referencia a datos inexistentes o en uso.'
    case '23514':
    case '22P02':
    case '22003':
    case '23502':
      return msg && isOwnDbMessage(msg) ? msg : 'Los datos ingresados no son válidos.'
    case 'P0001':
    case 'P0002':
      return msg && isOwnDbMessage(msg) ? msg : GENERIC
    case 'PGRST301':
    case 'PGRST303':
      return 'Su sesión expiró. Ingrese nuevamente.'
  }
  if (/Failed to fetch|NetworkError|fetch failed/i.test(msg)) return 'No hay conexión con el servidor. Verifique su internet.'
  return GENERIC
}

/** Lanza si la respuesta de Supabase trae error o viene vacía; devuelve los datos tipados. */
export function unwrap<T>(res: { data: T; error: unknown }): NonNullable<T> {
  if (res.error) throw res.error
  if (res.data === null || res.data === undefined) throw new AppError('El servidor no devolvió datos.')
  return res.data
}

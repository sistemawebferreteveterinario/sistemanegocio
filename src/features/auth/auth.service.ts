import { getSupabase } from '@/lib/supabase'
import { myContextSchema, type MyContext } from '@/types/domain'
import { AppError } from '@/lib/errors'

export async function fetchMyContext(): Promise<MyContext> {
  const { data, error } = await getSupabase().rpc('get_my_context')
  if (error) throw error
  const parsed = myContextSchema.safeParse(data)
  if (!parsed.success) throw new AppError('La respuesta del servidor no tiene el formato esperado.')
  return parsed.data
}

export async function signIn(email: string, password: string): Promise<void> {
  const { error } = await getSupabase().auth.signInWithPassword({ email: email.trim().toLowerCase(), password })
  if (error) throw error
}

export async function signOut(): Promise<void> {
  // scope 'local': cierra esta sesión; no revoca las de otros dispositivos del usuario.
  const { error } = await getSupabase().auth.signOut({ scope: 'local' })
  if (error) throw error
}

export async function requestPasswordReset(email: string): Promise<void> {
  const redirectTo = `${window.location.origin}${import.meta.env.BASE_URL}restablecer-contrasena`
  const { error } = await getSupabase().auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo })
  if (error) throw error
}

/** Verifica el enlace de recuperación cuando la plantilla de correo usa token_hash. */
export async function verifyRecoveryToken(tokenHash: string): Promise<void> {
  const { error } = await getSupabase().auth.verifyOtp({ type: 'recovery', token_hash: tokenHash })
  if (error) throw error
}

export async function updatePassword(password: string): Promise<void> {
  const { error } = await getSupabase().auth.updateUser({ password })
  if (error) throw error
}

/** Cambia la contraseña verificando primero la actual. */
export async function changePassword(email: string, currentPassword: string, newPassword: string): Promise<void> {
  const supabase = getSupabase()
  const { error: reauthError } = await supabase.auth.signInWithPassword({ email, password: currentPassword })
  if (reauthError) throw new AppError('La contraseña actual es incorrecta.')
  const { error } = await supabase.auth.updateUser({ password: newPassword })
  if (error) throw error
}

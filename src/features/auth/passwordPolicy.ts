import { z } from 'zod'

/** Política de contraseñas del sistema (también configurar en Supabase Auth → Password strength). */
export const passwordSchema = z
  .string()
  .min(10, 'Mínimo 10 caracteres')
  .max(72, 'Máximo 72 caracteres')
  .regex(/[a-z]/, 'Debe incluir una letra minúscula')
  .regex(/[A-Z]/, 'Debe incluir una letra mayúscula')
  .regex(/\d/, 'Debe incluir un número')

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email('Correo electrónico no válido'))

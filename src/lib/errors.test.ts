import { describe, expect, it } from 'vitest'
import { AppError, toUserMessage, unwrap } from './errors'

describe('toUserMessage', () => {
  it('muestra mensajes propios de las funciones SQL', () => {
    expect(toUserMessage({ code: 'P0001', message: 'Existencia insuficiente: disponible 10, requerido 25' })).toBe('Existencia insuficiente: disponible 10, requerido 25')
  })
  it('oculta detalles técnicos de PostgreSQL', () => {
    const msg = toUserMessage({ code: '23514', message: 'new row for relation "products" violates check constraint "products_sku_check"' })
    expect(msg).toBe('Los datos ingresados no son válidos.')
    expect(msg).not.toMatch(/products/)
  })
  it('traduce permisos denegados genéricos', () => {
    expect(toUserMessage({ code: '42501', message: 'permission denied for table sales' })).toBe('No tiene permiso para realizar esta operación.')
  })
  it('traduce duplicados', () => {
    expect(toUserMessage({ code: '23505', message: 'duplicate key value violates unique constraint' })).toMatch(/Ya existe/)
  })
  it('traduce credenciales inválidas de Auth', () => {
    expect(toUserMessage({ name: 'AuthApiError', message: 'Invalid login credentials' })).toBe('Correo o contraseña incorrectos.')
  })
  it('usa el mensaje de AppError', () => {
    expect(toUserMessage(new AppError('Mensaje claro'))).toBe('Mensaje claro')
  })
  it('mensaje genérico ante errores desconocidos', () => {
    expect(toUserMessage(undefined)).toMatch(/inesperado/)
  })
})

describe('unwrap', () => {
  it('devuelve datos o lanza el error', () => {
    expect(unwrap({ data: [1], error: null })).toEqual([1])
    expect(() => unwrap({ data: null, error: { code: '42501' } })).toThrow()
    expect(() => unwrap({ data: null, error: null })).toThrow(AppError)
  })
})

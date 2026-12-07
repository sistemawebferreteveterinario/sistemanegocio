/**
 * Base de datos local (SQLite) del programa de escritorio.
 * Fase 1: ajustes del equipo y bitácora de conexión. En el navegador no hace nada.
 */
import { isDesktop } from './platform'

type Db = { execute: (sql: string, args?: unknown[]) => Promise<unknown>; select: <T>(sql: string, args?: unknown[]) => Promise<T> }
let dbPromise: Promise<Db | null> | null = null

export function getLocalDb(): Promise<Db | null> {
  if (!isDesktop()) return Promise.resolve(null)
  dbPromise ??= import('@tauri-apps/plugin-sql')
    .then(({ default: Database }) => Database.load('sqlite:pos-local.db') as Promise<Db>)
    .catch(() => null)
  return dbPromise
}

export async function setLocalSetting(key: string, value: string): Promise<void> {
  const db = await getLocalDb()
  await db?.execute(
    "INSERT INTO ajustes_locales (clave, valor, actualizado) VALUES ($1, $2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, actualizado = excluded.actualizado",
    [key, value],
  )
}

export async function getLocalSetting(key: string): Promise<string | null> {
  const db = await getLocalDb()
  if (!db) return null
  const rows = await db.select<Array<{ valor: string }>>('SELECT valor FROM ajustes_locales WHERE clave = $1', [key])
  return rows[0]?.valor ?? null
}

export async function logConnection(online: boolean): Promise<void> {
  const db = await getLocalDb()
  await db?.execute('INSERT INTO bitacora_conexion (estado) VALUES ($1)', [online ? 'en_linea' : 'sin_internet'])
}

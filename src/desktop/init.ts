/**
 * Arranque del programa de escritorio: abre la base local, registra la versión
 * y empieza a vigilar la conexión desde la primera pantalla.
 */
import { isDesktop, APP_VERSION } from './platform'
import { getLocalDb, setLocalSetting } from './localDb'
import { startConnectionMonitor } from './connection'

export async function initDesktop(): Promise<void> {
  if (!isDesktop()) return
  startConnectionMonitor()
  const db = await getLocalDb()
  if (!db) return
  await setLocalSetting('version_programa', APP_VERSION)
  await setLocalSetting('ultimo_inicio', new Date().toISOString())
}

import { isDesktop } from './platform'

const FILTERS: Record<string, { name: string; extensions: string[] }> = {
  pdf: { name: 'Documento PDF', extensions: ['pdf'] },
  xlsx: { name: 'Libro de Excel', extensions: ['xlsx'] },
  csv: { name: 'Archivo CSV (Excel)', extensions: ['csv'] },
}

function browserDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

/**
 * Guarda un archivo generado (reporte PDF, Excel, CSV).
 * Navegador: descarga normal. Programa de escritorio: cuadro «Guardar como».
 * Devuelve false si el usuario canceló.
 */
export async function saveBlob(blob: Blob, fileName: string): Promise<boolean> {
  if (!isDesktop()) {
    browserDownload(blob, fileName)
    return true
  }
  const [{ save }, { writeFile }] = await Promise.all([import('@tauri-apps/plugin-dialog'), import('@tauri-apps/plugin-fs')])
  const ext = fileName.split('.').pop()?.toLowerCase() ?? ''
  const path = await save({ defaultPath: fileName, filters: FILTERS[ext] ? [FILTERS[ext]] : [] })
  if (!path) return false
  await writeFile(path, new Uint8Array(await blob.arrayBuffer()))
  return true
}

import { isAndroid, isDesktop } from './platform'

let seq = 0

/**
 * Abre una página imprimible (ticket, recibo, cierre de caja) en una ventana aparte.
 * Navegador: ventana emergente como siempre. Programa de escritorio: ventana propia.
 */
export function openAppWindow(path: string, title = 'Imprimir', size = { width: 440, height: 760 }) {
  const url = `${import.meta.env.BASE_URL}${path.replace(/^\//, '')}`
  if (!isDesktop()) {
    window.open(url, '_blank', `noopener,width=${size.width},height=${size.height}`)
    return
  }
  if (isAndroid()) {
    // Android: una sola pantalla. Se abre dentro de la app (sin imprimir automático) y se vuelve con «Volver».
    const inApp = url.replace(/([?&])imprimir=1&?/, '$1').replace(/[?&]$/, '')
    window.history.pushState({}, '', inApp)
    window.dispatchEvent(new PopStateEvent('popstate'))
    return
  }
  void import('@tauri-apps/api/webviewWindow').then(({ WebviewWindow }) => {
    // Las etiquetas «imprimir-*» tienen los mismos permisos mínimos que la ventana principal.
    const w = new WebviewWindow(`imprimir-${Date.now()}-${++seq}`, { url, title, width: size.width, height: size.height, center: true, focus: true })
    void w.once('tauri://error', () => window.open(url, '_blank'))
  })
}

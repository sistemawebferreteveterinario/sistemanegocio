/** ¿Hay una pantalla anterior de este mismo sistema a la que volver? (React Router guarda su posición en history.state.idx) */
export function canGoBack() {
  const idx = (window.history.state as { idx?: number } | null)?.idx
  return typeof idx === 'number' && idx > 0
}

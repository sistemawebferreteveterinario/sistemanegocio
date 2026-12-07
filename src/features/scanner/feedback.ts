/**
 * Sonidos cortos para confirmar cada lectura sin mirar la pantalla:
 * un «bip» agudo = agregado; dos tonos graves = problema.
 */
let ctx: AudioContext | null = null

function tone(freq: number, start: number, dur: number, gain = 0.08) {
  if (!ctx) return
  const osc = ctx.createOscillator()
  const g = ctx.createGain()
  osc.type = 'square'
  osc.frequency.value = freq
  g.gain.value = gain
  osc.connect(g).connect(ctx.destination)
  const t = ctx.currentTime + start
  osc.start(t)
  osc.stop(t + dur)
}

export function beep(kind: 'ok' | 'error' | 'warn') {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return
    ctx ??= new AC()
    if (ctx.state === 'suspended') void ctx.resume()
    if (kind === 'ok') tone(1760, 0, 0.08)
    else if (kind === 'warn') { tone(1200, 0, 0.08); tone(900, 0.12, 0.1) }
    else { tone(330, 0, 0.15, 0.1); tone(220, 0.2, 0.22, 0.1) }
  } catch { /* sin audio: no es crítico */ }
}

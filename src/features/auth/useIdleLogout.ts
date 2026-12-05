import { useEffect, useRef } from 'react'

const EVENTS = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel', 'scroll'] as const

/**
 * Ejecuta onIdle tras `minutes` sin actividad. La actividad se comparte entre
 * pestañas mediante localStorage para no cerrar la sesión de una pestaña activa.
 */
export function useIdleLogout(minutes: number | null, onIdle: () => void) {
  const onIdleRef = useRef(onIdle)
  useEffect(() => {
    onIdleRef.current = onIdle
  }, [onIdle])

  useEffect(() => {
    if (!minutes || minutes <= 0) return
    const key = 'pos.lastActivity'
    const limit = minutes * 60_000
    let lastWrite = 0
    const touch = () => {
      const now = Date.now()
      if (now - lastWrite > 15_000) {
        lastWrite = now
        window.localStorage.setItem(key, String(now))
      }
    }
    touch()
    EVENTS.forEach((ev) => window.addEventListener(ev, touch, { passive: true }))
    const timer = window.setInterval(() => {
      const last = Number(window.localStorage.getItem(key) ?? Date.now())
      if (Date.now() - last > limit) onIdleRef.current()
    }, 30_000)
    return () => {
      EVENTS.forEach((ev) => window.removeEventListener(ev, touch))
      window.clearInterval(timer)
    }
  }, [minutes])
}

import { useEffect, useRef } from 'react'

const EVENTS = ['mousemove', 'mousedown', 'keydown', 'wheel', 'touchstart'] as const

/** Calls `onIdle` after `minutes` without any mouse or keyboard activity. */
export function useIdleSignOut(minutes: number, onIdle: () => void): void {
  const last = useRef(Date.now())
  const cb = useRef(onIdle)
  cb.current = onIdle

  useEffect(() => {
    if (!minutes || minutes <= 0) return
    last.current = Date.now()
    const touch = () => { last.current = Date.now() }
    EVENTS.forEach((e) => window.addEventListener(e, touch, { passive: true }))
    const timer = window.setInterval(() => {
      if (Date.now() - last.current >= minutes * 60_000) cb.current()
    }, 15_000)
    return () => {
      EVENTS.forEach((e) => window.removeEventListener(e, touch))
      window.clearInterval(timer)
    }
  }, [minutes])
}

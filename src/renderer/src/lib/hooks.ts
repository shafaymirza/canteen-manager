import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, errorMessage } from './api'

/** Loads data when `deps` change; `reload()` loads it again. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [tick, setTick] = useState(0)
  const fn = useRef(load)
  fn.current = load
  useEffect(() => {
    let live = true
    setLoading(true)
    fn.current()
      .then((d) => { if (live) { setData(d); setError(null) } })
      .catch((e) => { if (live) setError(errorMessage(e)) })
      .finally(() => { if (live) setLoading(false) })
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { data, error, loading, reload }
}

/**
 * Runs an action, tracking busy state and its error message. A second click while it runs is ignored, so nothing is
 * saved twice. `duplicate` turns true once the user has been warned that the same thing is already entered.
 */
export function useAction(): { busy: boolean; duplicate: boolean; error: string | null; setError: (e: string | null) => void; run: <T>(fn: () => Promise<T>) => Promise<T | undefined> } {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [duplicate, setDuplicate] = useState(false)
  const running = useRef(false)
  const run = useCallback(async <T,>(fn: () => Promise<T>) => {
    if (running.current) return undefined
    running.current = true
    setBusy(true)
    setError(null)
    try {
      return await fn()
    } catch (e) {
      setError(errorMessage(e))
      setDuplicate(e instanceof ApiError && e.code === 'duplicate')
      return undefined
    } finally {
      running.current = false
      setBusy(false)
    }
  }, [])
  return { busy, duplicate, error, setError, run }
}

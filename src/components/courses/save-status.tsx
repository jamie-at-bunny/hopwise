import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

const SAVE_LABELS: Record<SaveState, string> = {
  idle: '',
  saving: 'Saving…',
  saved: 'All changes saved',
  error: 'Some changes were not saved',
}

interface SaveContextValue {
  state: SaveState
  /** Follows a server function call. A `{ ok: false }` result or a rejection counts as not saved. */
  track: <T extends { ok: boolean }>(promise: Promise<T>) => Promise<T>
  /** `track` for callers that treat a rejection like a refusal: resolves to null instead of throwing. */
  attempt: <T extends { ok: boolean }>(promise: Promise<T>) => Promise<T | null>
}

const SaveContext = createContext<SaveContextValue | null>(null)

export function SaveStatusProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState(0)
  const [last, setLast] = useState<Exclude<SaveState, 'saving'>>('idle')

  const track = useCallback(async <T extends { ok: boolean }>(promise: Promise<T>): Promise<T> => {
    setPending((n) => n + 1)
    try {
      const value = await promise
      setLast(value.ok ? 'saved' : 'error')
      return value
    } catch (error) {
      setLast('error')
      throw error
    } finally {
      setPending((n) => n - 1)
    }
  }, [])

  const attempt = useCallback(
    <T extends { ok: boolean }>(promise: Promise<T>): Promise<T | null> => track(promise).catch(() => null),
    [track],
  )

  const value = useMemo<SaveContextValue>(
    () => ({ state: pending > 0 ? 'saving' : last, track, attempt }),
    [pending, last, track, attempt],
  )

  return <SaveContext.Provider value={value}>{children}</SaveContext.Provider>
}

export function useSaveStatus(): SaveContextValue {
  const ctx = useContext(SaveContext)
  if (!ctx) throw new Error('useSaveStatus needs SaveStatusProvider')
  return ctx
}

export function SaveIndicator() {
  const { state } = useSaveStatus()

  return (
    <span
      role="status"
      aria-live="polite"
      className={state === 'error' ? 'text-sm font-medium text-danger' : 'text-sm text-muted-foreground'}
    >
      {SAVE_LABELS[state]}
    </span>
  )
}

/**
 * Debounces a save. `schedule(run)` replaces any pending run for this hook;
 * `flush()` runs it now (call on blur). Pending work runs on unmount.
 */
export function useDebouncedSave(delay = 700) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<(() => void) | null>(null)

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const run = pending.current
    pending.current = null
    run?.()
  }, [])

  const schedule = useCallback(
    (run: () => void) => {
      pending.current = run
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(flush, delay)
    },
    [delay, flush],
  )

  useEffect(() => flush, [flush])

  return { schedule, flush }
}

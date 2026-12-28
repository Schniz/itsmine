import { useEffect, useRef, useState } from 'react'

/** Current unix seconds, refreshed on an interval (for relative labels). */
export function useNow(intervalMs = 30000): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), intervalMs)
    return () => clearInterval(t)
  }, [intervalMs])
  return now
}

/** Debounced value. */
export function useDebounced<T>(value: T, delayMs: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), delayMs)
    return () => clearTimeout(t)
  }, [value, delayMs])
  return v
}

/** Latest value in a ref. */
export function useLatest<T>(value: T) {
  const ref = useRef(value)
  ref.current = value
  return ref
}

/** Move keyboard focus off chrome (menu triggers, buttons) when the list cursor takes over,
 *  so Enter/Space go to the list shortcuts instead of re-activating the last button. */
export function blurActiveIfNotInput() {
  if (typeof document === 'undefined') return
  const el = document.activeElement as HTMLElement | null
  if (!el || el === document.body) return
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return
  if (el.getAttribute('role') === 'combobox') return
  el.blur()
}

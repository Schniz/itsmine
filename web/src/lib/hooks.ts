import { useEffect, useRef, useState } from 'react'

/** Phone layout: narrow screens, and touch devices in portrait or landscape. Mirrors the CSS media query. */
export const PHONE_QUERY = '(max-width: 720px), (pointer: coarse) and (max-width: 1024px)'

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => (typeof window !== 'undefined' ? window.matchMedia(query).matches : false))
  useEffect(() => {
    const mq = window.matchMedia(query)
    const onChange = () => setMatches(mq.matches)
    onChange()
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [query])
  return matches
}

export function useIsPhone(): boolean {
  return useMediaQuery(PHONE_QUERY)
}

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

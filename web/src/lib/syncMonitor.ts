// Polls /api/sync for ledger sync state and on-demand one-time codes. One global monitor.
import { useSyncExternalStore } from 'react'
import { fetchSyncStatus, requestSyncNow, submitSyncCode } from './api'
import { refreshSources } from './store'
import { finishedSources, pollDelayMs, sameSyncStatuses } from './syncControl'
import type { SyncStatus } from './types'

export type SyncMonitorState = {
  /** False after /api/sync answers 404 (an older server). */
  supported: boolean
  statuses: SyncStatus[]
  error: string | null
}

let state: SyncMonitorState = { supported: true, statuses: [], error: null }
const listeners = new Set<() => void>()

function setState(next: SyncMonitorState) {
  state = next
  for (const l of listeners) l()
}

export function getSyncMonitorState(): SyncMonitorState {
  return state
}

export function subscribeSyncMonitor(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useSyncMonitor(): SyncMonitorState {
  return useSyncExternalStore(subscribeSyncMonitor, getSyncMonitorState, getSyncMonitorState)
}

let initialized = false
let timer: number | null = null
let pollPromise: Promise<void> | null = null
let queued = false
/** Bumped on reset so in-flight polls cannot touch state, schedule timers or emit. */
let epoch = 0
let onVisibility: (() => void) | null = null
let onFocus: (() => void) | null = null

function isHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden
}

function clearTimer() {
  if (timer !== null) {
    if (typeof window !== 'undefined') window.clearTimeout(timer)
    timer = null
  }
}

function schedule() {
  clearTimer()
  if (!state.supported || isHidden() || typeof window === 'undefined') return
  timer = window.setTimeout(() => {
    timer = null
    void refreshSyncNow()
  }, pollDelayMs(state.statuses))
}

async function fetchOnce(gen: number): Promise<void> {
  try {
    const next = await fetchSyncStatus()
    if (gen !== epoch) return
    if (next === null) {
      setState({ supported: false, statuses: [], error: null })
      return
    }
    const prev = state.statuses
    const finished = finishedSources(prev, next)
    const same = sameSyncStatuses(prev, next)
    if (!same || !state.supported || state.error !== null) {
      setState({ supported: true, statuses: same ? prev : next, error: null })
    }
    if (finished.length) void refreshSources()
  } catch (err) {
    if (gen !== epoch) return
    const message = (err as Error)?.message || 'Cannot reach itsmine'
    if (state.error !== message) setState({ ...state, error: message })
  }
}

/** Poll now. The promise resolves after a status response newer than this call arrived. */
export function refreshSyncNow(): Promise<void> {
  if (!initialized || !state.supported) return Promise.resolve()
  clearTimer()
  if (isHidden()) return Promise.resolve()
  if (pollPromise) {
    queued = true
    return pollPromise
  }
  const gen = epoch
  const p = (async () => {
    try {
      do {
        queued = false
        await fetchOnce(gen)
        if (gen !== epoch) return
      } while (queued && state.supported && !isHidden())
    } finally {
      if (gen === epoch) {
        pollPromise = null
        schedule()
      }
    }
  })()
  pollPromise = p
  return p
}

function bindListeners() {
  if (typeof window === 'undefined' || onVisibility) return
  onVisibility = () => {
    if (document.hidden) clearTimer()
    else void refreshSyncNow()
  }
  onFocus = () => {
    if (!document.hidden) void refreshSyncNow()
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('focus', onFocus)
}

function unbindListeners() {
  if (onVisibility) document.removeEventListener('visibilitychange', onVisibility)
  if (onFocus && typeof window !== 'undefined') window.removeEventListener('focus', onFocus)
  onVisibility = null
  onFocus = null
}

export function initSyncMonitor(): void {
  if (initialized || typeof window === 'undefined') return
  initialized = true
  bindListeners()
  void refreshSyncNow()
}

/** Stop polling, forget statuses and drop all listeners (sign-out or 401). */
export function resetSyncMonitor(): void {
  epoch++
  clearTimer()
  unbindListeners()
  initialized = false
  pollPromise = null
  queued = false
  state = { supported: true, statuses: [], error: null }
  for (const l of listeners) l()
}

export async function triggerSyncNow(source: string): Promise<void> {
  await requestSyncNow(source)
  await refreshSyncNow()
}

export async function submitOneTimeCode(source: string, code: string): Promise<void> {
  await submitSyncCode(source, code)
  await refreshSyncNow()
}

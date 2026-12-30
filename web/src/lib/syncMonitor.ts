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

async function fetchOnce(): Promise<void> {
  try {
    const next = await fetchSyncStatus()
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
    const message = (err as Error)?.message || 'Cannot reach itsmine'
    if (state.error !== message) setState({ ...state, error: message })
  }
}

/** Poll now. The promise resolves after a status response newer than this call arrived. */
export function refreshSyncNow(): Promise<void> {
  if (!state.supported) return Promise.resolve()
  clearTimer()
  if (isHidden()) return Promise.resolve()
  if (pollPromise) {
    queued = true
    return pollPromise
  }
  pollPromise = (async () => {
    try {
      do {
        queued = false
        await fetchOnce()
      } while (queued && state.supported && !isHidden())
    } finally {
      pollPromise = null
      schedule()
    }
  })()
  return pollPromise
}

export function initSyncMonitor(): void {
  if (initialized || typeof window === 'undefined') return
  initialized = true
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearTimer()
    else void refreshSyncNow()
  })
  window.addEventListener('focus', () => {
    if (!document.hidden) void refreshSyncNow()
  })
  void refreshSyncNow()
}

export async function triggerSyncNow(source: string): Promise<void> {
  await requestSyncNow(source)
  await refreshSyncNow()
}

export async function submitOneTimeCode(source: string, code: string): Promise<void> {
  await submitSyncCode(source, code)
  await refreshSyncNow()
}

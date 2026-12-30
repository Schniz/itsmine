// Pure helpers for the on-demand ledger sync and one-time-code prompt. No React, no DOM.
import { formatDuration, formatRelative } from './format'
import type { SyncStatus } from './types'

export const SYNC_POLL_FAST_MS = 2000
export const SYNC_POLL_SLOW_MS = 30000

/** Keep only ASCII digits and at most 8 of them. The code is never persisted. */
export function normalizeCodeInput(raw: string): string {
  return raw.replace(/[^0-9]/g, '').slice(0, 8)
}

/** The server accepts 4 to 8 ASCII digits. */
export function isValidCode(code: string): boolean {
  return /^[0-9]{4,8}$/.test(code)
}

export function needsCodeSources(statuses: SyncStatus[]): SyncStatus[] {
  return statuses.filter((s) => s.state === 'needs_code')
}

export function hasActiveSync(statuses: SyncStatus[]): boolean {
  return statuses.some((s) => s.state === 'running' || s.state === 'needs_code')
}

export function pollDelayMs(statuses: SyncStatus[]): number {
  return hasActiveSync(statuses) ? SYNC_POLL_FAST_MS : SYNC_POLL_SLOW_MS
}

export function secondsLeft(deadline: number | null, now: number): number | null {
  if (deadline === null) return null
  return Math.max(0, deadline - now)
}

export function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
  return `${m}:${String(sec).padStart(2, '0')}`
}

export function formatLastSuccess(lastSuccess: number | null, now: number): string {
  if (lastSuccess === null) return 'Never'
  return formatRelative(lastSuccess, now)
}

export function formatNextRun(nextRun: number | null, now: number): string {
  if (nextRun === null) return 'Not scheduled'
  if (nextRun <= now) return 'Due now'
  return `in ${formatDuration(nextRun - now)}`
}

export function syncStateLabel(state: SyncStatus['state']): string {
  switch (state) {
    case 'running':
      return 'Syncing'
    case 'needs_code':
      return 'Needs code'
    default:
      return 'Idle'
  }
}

export function sameSyncStatus(a: SyncStatus, b: SyncStatus): boolean {
  return (
    a.source === b.source &&
    a.state === b.state &&
    a.message === b.message &&
    a.code_deadline === b.code_deadline &&
    a.next_run === b.next_run &&
    a.last_success === b.last_success
  )
}

export function sameSyncStatuses(a: SyncStatus[], b: SyncStatus[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (!sameSyncStatus(a[i]!, b[i]!)) return false
  }
  return true
}

/**
 * Sources whose scrape finished between two polls: the state went back to idle, or last_success
 * changed (a scheduled scrape can start and finish between two slow polls).
 */
export function finishedSources(prev: SyncStatus[], next: SyncStatus[]): string[] {
  if (!prev.length) return []
  const before = new Map(prev.map((s) => [s.source, s]))
  const out: string[] = []
  for (const s of next) {
    const p = before.get(s.source)
    if (!p) continue
    const wasActive = p.state !== 'idle'
    const successChanged = s.last_success !== null && s.last_success !== p.last_success
    if ((wasActive && s.state === 'idle') || successChanged) out.push(s.source)
  }
  return out
}

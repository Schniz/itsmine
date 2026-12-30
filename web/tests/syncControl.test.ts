import { describe, expect, test } from 'bun:test'
import { ApiHttpError, fetchSyncStatus, requestSyncNow, submitSyncCode } from '../src/lib/api'
import {
  SYNC_POLL_FAST_MS,
  SYNC_POLL_SLOW_MS,
  finishedSources,
  formatCountdown,
  formatLastSuccess,
  formatNextRun,
  hasActiveSync,
  isValidCode,
  needsCodeSources,
  normalizeCodeInput,
  pollDelayMs,
  sameSyncStatuses,
  secondsLeft,
  syncStateLabel,
} from '../src/lib/syncControl'
import type { SyncStatus } from '../src/lib/types'

function status(partial: Partial<SyncStatus> & { source: string }): SyncStatus {
  return {
    state: 'idle',
    message: '',
    code_deadline: null,
    next_run: null,
    last_success: null,
    ...partial,
  }
}

describe('one-time code input', () => {
  test('keeps only 4 to 8 ASCII digits', () => {
    expect(normalizeCodeInput('12 34-56')).toBe('123456')
    expect(normalizeCodeInput('123456789')).toBe('12345678')
    expect(normalizeCodeInput('abc')).toBe('')
    expect(normalizeCodeInput('١٢٣٤')).toBe('') // Arabic-Indic digits are not ASCII
    expect(isValidCode('123')).toBe(false)
    expect(isValidCode('1234')).toBe(true)
    expect(isValidCode('00012345')).toBe(true)
    expect(isValidCode('12345678')).toBe(true)
    expect(isValidCode('123456789')).toBe(false)
    expect(isValidCode('12a4')).toBe(false)
  })
})

describe('polling cadence', () => {
  test('is fast while a source runs or needs a code', () => {
    expect(hasActiveSync([])).toBe(false)
    expect(pollDelayMs([])).toBe(SYNC_POLL_SLOW_MS)
    expect(pollDelayMs([status({ source: 'bank', state: 'idle' })])).toBe(SYNC_POLL_SLOW_MS)
    expect(pollDelayMs([status({ source: 'bank', state: 'running' })])).toBe(SYNC_POLL_FAST_MS)
    expect(pollDelayMs([status({ source: 'bank', state: 'needs_code' })])).toBe(SYNC_POLL_FAST_MS)
    expect(
      pollDelayMs([status({ source: 'a', state: 'idle' }), status({ source: 'b', state: 'needs_code' })])
    ).toBe(SYNC_POLL_FAST_MS)
  })

  test('lists only sources waiting for a code, in order', () => {
    const a = status({ source: 'a', state: 'needs_code', code_deadline: 100 })
    const b = status({ source: 'b', state: 'running' })
    const c = status({ source: 'c', state: 'needs_code', code_deadline: 200 })
    expect(needsCodeSources([b, a, c])).toEqual([a, c])
  })
})

describe('deadline countdown', () => {
  test('seconds left and clock format', () => {
    expect(secondsLeft(null, 100)).toBeNull()
    expect(secondsLeft(140, 100)).toBe(40)
    expect(secondsLeft(90, 100)).toBe(0)
    expect(formatCountdown(0)).toBe('0:00')
    expect(formatCountdown(9)).toBe('0:09')
    expect(formatCountdown(65)).toBe('1:05')
    expect(formatCountdown(3600)).toBe('1:00:00')
    expect(formatCountdown(3723)).toBe('1:02:03')
  })
})

describe('labels', () => {
  test('state labels, last success and next run', () => {
    expect(syncStateLabel('idle')).toBe('Idle')
    expect(syncStateLabel('running')).toBe('Syncing')
    expect(syncStateLabel('needs_code')).toBe('Needs code')
    expect(formatLastSuccess(null, 1000)).toBe('Never')
    expect(formatLastSuccess(990, 1000)).toBe('just now')
    expect(formatLastSuccess(700, 1000)).toBe('5m ago')
    expect(formatNextRun(null, 1000)).toBe('Not scheduled')
    expect(formatNextRun(900, 1000)).toBe('Due now')
    expect(formatNextRun(1120, 1000)).toBe('in 2m')
    expect(formatNextRun(1030, 1000)).toBe('in 30s')
  })
})

describe('sync API calls', () => {
  test('fetchSyncStatus returns null on 404 and the list otherwise', async () => {
    const original = globalThis.fetch
    try {
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: { code: 'not_found', message: 'Not found' } }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        })) as unknown as typeof fetch
      expect(await fetchSyncStatus()).toBeNull()

      const sources: SyncStatus[] = [{ source: 'bank', state: 'idle', message: '', code_deadline: null, next_run: null, last_success: null }]
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ sources }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })) as unknown as typeof fetch
      expect(await fetchSyncStatus()).toEqual(sources)
    } finally {
      globalThis.fetch = original
    }
  })

  test('POST bodies are JSON and errors keep the server code and message', async () => {
    const original = globalThis.fetch
    const calls: { input: string; init?: RequestInit }[] = []
    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ input: String(input), init })
        return new Response('{}', { status: 202, headers: { 'content-type': 'application/json' } })
      }) as typeof fetch
      await requestSyncNow('bank')
      await submitSyncCode('bank', '0042')
      expect(calls.map((c) => `${c.init?.method} ${c.input}`)).toEqual(['POST /api/sync', 'POST /api/sync/code'])
      expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ source: 'bank' })
      expect(JSON.parse(String(calls[1]!.init?.body))).toEqual({ source: 'bank', code: '0042' })

      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: { code: 'bad_code', message: 'The code is not correct' } }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        })) as unknown as typeof fetch
      try {
        await submitSyncCode('bank', '111111')
        throw new Error('expected failure')
      } catch (err) {
        expect(err).toBeInstanceOf(ApiHttpError)
        const e = err as ApiHttpError
        expect(e.status).toBe(400)
        expect(e.code).toBe('bad_code')
        expect(e.message).toBe('The code is not correct')
      }
    } finally {
      globalThis.fetch = original
    }
  })
})

describe('status comparison and finished syncs', () => {
  test('sameSyncStatuses compares fields, not identity', () => {
    const a = [status({ source: 'bank', state: 'running', message: 'x' })]
    const b = [status({ source: 'bank', state: 'running', message: 'x' })]
    expect(sameSyncStatuses(a, a)).toBe(true)
    expect(sameSyncStatuses(a, b)).toBe(true)
    expect(sameSyncStatuses(a, [status({ source: 'bank', state: 'idle', message: 'x' })])).toBe(false)
    expect(sameSyncStatuses(a, [])).toBe(false)
  })

  test('finishedSources detects transitions and new successes', () => {
    expect(finishedSources([], [status({ source: 'bank', last_success: 10 })])).toEqual([])

    // running -> idle
    expect(
      finishedSources(
        [status({ source: 'bank', state: 'running' })],
        [status({ source: 'bank', state: 'idle', last_success: 100 })]
      )
    ).toEqual(['bank'])

    // needs_code -> idle
    expect(
      finishedSources(
        [status({ source: 'bank', state: 'needs_code', code_deadline: 50 })],
        [status({ source: 'bank', state: 'idle' })]
      )
    ).toEqual(['bank'])

    // scheduled scrape that started and finished between slow polls
    expect(
      finishedSources(
        [status({ source: 'bank', state: 'idle', last_success: 10 })],
        [status({ source: 'bank', state: 'idle', last_success: 20 })]
      )
    ).toEqual(['bank'])

    // still idle, nothing new
    expect(
      finishedSources(
        [status({ source: 'bank', state: 'idle', last_success: 10 })],
        [status({ source: 'bank', state: 'idle', last_success: 10 })]
      )
    ).toEqual([])

    // running and still running for the same success
    expect(
      finishedSources(
        [status({ source: 'a', state: 'running', last_success: 10 })],
        [status({ source: 'a', state: 'running', last_success: 10 })]
      )
    ).toEqual([])

    // needs_code -> running is not a finish
    expect(
      finishedSources(
        [status({ source: 'a', state: 'needs_code' })],
        [status({ source: 'a', state: 'running' })]
      )
    ).toEqual([])

    // new source is not a finish
    expect(
      finishedSources(
        [status({ source: 'a', state: 'idle', last_success: 10 })],
        [status({ source: 'a', state: 'idle', last_success: 10 }), status({ source: 'b', state: 'idle', last_success: 5 })]
      )
    ).toEqual([])
  })
})

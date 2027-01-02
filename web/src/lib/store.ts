// Local-first data store: memory cache + IndexedDB persistence + revision polling + incremental sync.
//
// Round 2 rules:
// - Cached data is never discarded on a revision change. Lists are refetched in the background and
//   swapped atomically (unchanged item identities are reused). Chat deltas come from /api/changes and
//   are applied to loaded and IndexedDB-cached threads before the cursor advances.
// - A thread at the head (prev === null) accepts new messages; a thread with a newer/older gap keeps
//   its window contiguous instead of creating holes.
// - The changes head cursor is taken before an initial load and persisted with the cache.
import { useCallback, useRef, useSyncExternalStore } from 'react'
import {
  ApiHttpError,
  fetchAccounts,
  fetchBalances,
  fetchChanges,
  fetchChats,
  fetchContacts,
  fetchMessages,
  fetchSources,
  fetchTransactions,
} from './api'
import { idbDel, idbGet, idbKeys, idbSet } from './idb'
import {
  applyAroundPage,
  applyNewerPage,
  applyOlderPage,
  mergeMessages,
  sortNewestFirst,
  threadFromInitialPage,
  type ChatThread,
} from './messages'
import type { ChatFilter } from './router'
import {
  applyChangesToCachedThread,
  applyChangesToThread,
  groupChangesByChat,
  reconcileList,
  sameAccount,
  sameChat,
  sameContact,
  sameTxn,
  toCachedThread,
  type CachedThreadData,
} from './sync'
import type { Account, Balance, Chat, Contact, Message, Source, Txn } from './types'

export type SourceData = {
  chats: Chat[] | null
  contacts: Contact[] | null
  accounts: Account[] | null
  transactions: Txn[] | null
  balances: Record<string, Balance[]>
  threads: Record<string, ChatThread>
  threadErrors: Record<string, string>
  revision: string | null
  /** Head cursor of /api/changes up to which changes have been applied to memory + IndexedDB. */
  changesCursor: string | null
  loadingLists: boolean
  error: string | null
}

export type AppState = {
  ready: boolean
  sources: Source[]
  sourcesLoaded: boolean
  pollError: string | null
  data: Record<string, SourceData>
}

function emptySourceData(): SourceData {
  return {
    chats: null,
    contacts: null,
    accounts: null,
    transactions: null,
    balances: {},
    threads: {},
    threadErrors: {},
    revision: null,
    changesCursor: null,
    loadingLists: false,
    error: null,
  }
}

let state: AppState = {
  ready: false,
  sources: [],
  sourcesLoaded: false,
  pollError: null,
  data: {},
}

const listeners = new Set<() => void>()
function emit() {
  for (const l of listeners) l()
}

function setState(next: AppState) {
  state = next
  emit()
}

export function getState(): AppState {
  return state
}

export function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useStore(): AppState {
  return useSyncExternalStore(subscribe, getState, getState)
}

/**
 * Subscribe to one slice of the store. The selector must return a primitive or a stable reference
 * from the store (an array/object kept by the store); returned values are compared with Object.is.
 */
export function useStoreSelector<T>(selector: (s: AppState) => T): T {
  const selectorRef = useRef(selector)
  selectorRef.current = selector
  const cacheRef = useRef<{ state: AppState; value: T } | null>(null)
  const getSnapshot = useCallback(() => {
    const s = state
    const c = cacheRef.current
    if (c && c.state === s) return c.value
    const value = selectorRef.current(s)
    if (c && Object.is(value, c.value)) {
      c.state = s
      return c.value
    }
    cacheRef.current = { state: s, value }
    return value
  }, [])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

function patchData(source: string, fn: (d: SourceData) => SourceData) {
  const prev = state.data[source] ?? emptySourceData()
  const next = fn(prev)
  if (next === prev) return
  setState({ ...state, data: { ...state.data, [source]: next } })
}

export function threadKey(chatId: string, filter?: ChatFilter): string {
  if (!filter) return chatId
  const { q, kind, sender } = filter
  if (!q && !kind && !sender) return chatId
  return `${chatId}|q=${q}|k=${kind}|s=${sender}`
}

export function hasChatFilter(filter?: ChatFilter): boolean {
  return Boolean(filter && (filter.q || filter.kind || filter.sender))
}

function activeFilterOf(filter?: ChatFilter): ChatFilter | undefined {
  if (!filter) return undefined
  if (!filter.q && !filter.kind && !filter.sender) return undefined
  return { q: filter.q, kind: filter.kind, sender: filter.sender }
}

const ALL = new Set<string>()
function begin(tag: string): boolean {
  if (ALL.has(tag)) return false
  ALL.add(tag)
  return true
}
function end(tag: string) {
  ALL.delete(tag)
}

function idle(fn: () => void, delay = 300) {
  if (typeof window === 'undefined') return
  window.setTimeout(fn, delay)
}

// ---------------------------------------------------------------------------
// Cache keys

const sourcesKey = 'sources:v1'
const dataKey = (source: string) => `data:v1:${source}`
const threadIdbKey = (source: string, chatId: string) => `thread:v1:${source}:${chatId}`
const threadIdbPrefix = (source: string) => `thread:v1:${source}:`

type CachedData = {
  revision: string | null
  chats?: Chat[] | null
  contacts?: Contact[] | null
  accounts?: Account[] | null
  transactions?: Txn[] | null
  changesCursor?: string | null
}
type CachedThread = {
  revision: string | null
  messages: Message[]
  next: string | null
  prev: string | null
}

// ---------------------------------------------------------------------------
// Runtime bookkeeping (not rendered)

type SyncRuntime = { running: boolean; pending: string | null }
const syncRuntime = new Map<string, SyncRuntime>()
/** Backends without /api/changes: fall back to background refetch + thread revalidation. */
const legacySources = new Set<string>()

function isMissingEndpoint(err: unknown): boolean {
  return err instanceof ApiHttpError && err.status === 404
}

function sameSources(a: Source[], b: Source[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!
    const y = b[i]!
    if (x.name !== y.name || x.kind !== y.kind || x.revision !== y.revision) return false
  }
  return true
}

// ---------------------------------------------------------------------------
// Boot & polling

let initialized = false
let pollTimer: ReturnType<typeof setInterval> | null = null
/** Bumped by resetStore so in-flight work from a previous session cannot mutate state or cache. */
let epoch = 0

function stale(gen: number): boolean {
  return gen !== epoch
}

export function initStore() {
  if (initialized) return
  initialized = true
  void boot()
}

/** Stop polling and drop all in-memory state (sign-out or 401). IndexedDB is cleared separately. */
export function resetStore() {
  epoch++
  if (pollTimer !== null) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  initialized = false
  ALL.clear()
  syncRuntime.clear()
  legacySources.clear()
  state = { ready: false, sources: [], sourcesLoaded: false, pollError: null, data: {} }
  emit()
}

async function boot() {
  const gen = epoch
  let cachedSources: Source[] | null = null
  // 1. Paint lists from cache immediately. Do not wait for every cached thread: thread caches are
  //    read on demand by ensureThread, and hydrated in the background after revalidation starts.
  try {
    const cs = await idbGet<Source[]>(sourcesKey)
    if (stale(gen)) return
    if (cs && Array.isArray(cs)) {
      cachedSources = cs
      const data: Record<string, SourceData> = {}
      await Promise.all(
        cs.map(async (s) => {
          const d = emptySourceData()
          const cd = await idbGet<CachedData>(dataKey(s.name))
          if (cd && (cd.chats !== undefined || cd.accounts !== undefined)) {
            d.chats = cd.chats ?? null
            d.contacts = cd.contacts ?? null
            d.accounts = cd.accounts ?? null
            d.transactions = cd.transactions ?? null
            d.revision = cd.revision ?? null
            d.changesCursor = cd.changesCursor ?? null
            data[s.name] = d
          }
        })
      )
      if (stale(gen)) return
      setState({ ...state, ready: true, sources: cs, data })
    }
  } catch {
    /* cache is best effort */
  }
  if (stale(gen)) return
  if (!state.ready) setState({ ...state, ready: true })

  // 2. Revalidate with the server right away.
  await refreshSources()
  if (stale(gen)) return
  // 3. Hydrate cached threads in the background now (never blocks first paint or revalidation).
  if (cachedSources) {
    const sources = cachedSources
    const schedule = () => void hydrateCachedThreads(sources, gen)
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }
    if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(schedule, { timeout: 800 })
    else window.setTimeout(schedule, 0)
  }
  if (!pollTimer && typeof window !== 'undefined') {
    pollTimer = setInterval(() => {
      if (stale(gen)) return
      if (typeof document !== 'undefined' && document.hidden) return
      void refreshSources()
    }, 4000)
  }
}

async function hydrateCachedThreads(sources: Source[], gen: number) {
  for (const s of sources) {
    if (stale(gen)) return
    if (s.kind !== 'chat') continue
    if (!state.data[s.name]) continue
    const prefix = threadIdbPrefix(s.name)
    let keys: string[]
    try {
      keys = await idbKeys(prefix)
    } catch {
      continue
    }
    if (stale(gen)) return
    for (const k of keys) {
      if (stale(gen)) return
      const chatId = k.slice(prefix.length)
      if (state.data[s.name]?.threads[chatId]?.loadedInitial) continue
      const ct = await idbGet<CachedThread>(k)
      if (stale(gen)) return
      if (ct && Array.isArray(ct.messages) && ct.messages.length) {
        patchData(s.name, (d) => {
          if (d.threads[chatId]?.loadedInitial) return d
          const t: ChatThread = {
            ...threadFromInitialPage({ messages: ct.messages, next: ct.next, prev: ct.prev }, true),
            chatId,
            loadedInitial: true,
          }
          return { ...d, threads: { ...d.threads, [chatId]: t } }
        })
      }
    }
  }
}

export async function refreshSources(): Promise<void> {
  const gen = epoch
  let fresh: Source[]
  try {
    fresh = await fetchSources()
  } catch (err) {
    if (stale(gen)) return
    const msg = (err as Error).message || 'Cannot reach itsmine'
    if (state.pollError !== msg) setState({ ...state, pollError: msg })
    return
  }
  if (stale(gen)) return
  const prev = state.sources
  if (!sameSources(prev, fresh) || !state.sourcesLoaded || state.pollError !== null) {
    setState({ ...state, sources: fresh, sourcesLoaded: true, pollError: null })
  }
  if (!sameSources(prev, fresh)) void idbSet(sourcesKey, fresh)

  for (const s of fresh) {
    const d = state.data[s.name]
    // Sources are loaded lazily when first viewed (ensureSource), so inactive sources do not
    // compete with the active one on cold start or on every live revision.
    if (!d) continue
    if (s.kind === 'chat') {
      const needsInit = d.chats === null || d.contacts === null || (!legacySources.has(s.name) && d.changesCursor === null)
      if (needsInit || d.revision !== s.revision) requestSync(s.name, s.kind, s.revision)
    } else {
      const needsInit = d.accounts === null || d.transactions === null
      if (needsInit || d.revision !== s.revision) requestSync(s.name, s.kind, s.revision)
    }
  }
  // Drop data for sources that disappeared.
  const names = new Set(fresh.map((s) => s.name))
  for (const s of prev) {
    if (!names.has(s.name) && state.data[s.name]) {
      const nextData = { ...state.data }
      delete nextData[s.name]
      setState({ ...state, data: nextData })
    }
  }
}

function requestSync(source: string, kind: 'chat' | 'ledger', targetRevision: string) {
  let rt = syncRuntime.get(source)
  if (!rt) {
    rt = { running: false, pending: null }
    syncRuntime.set(source, rt)
  }
  if (rt.running) {
    rt.pending = targetRevision
    return
  }
  rt.running = true
  const gen = epoch
  void (async () => {
    let rev: string | null = targetRevision
    try {
      while (rev !== null) {
        if (stale(gen)) break
        rt!.pending = null
        try {
          await syncSource(source, kind, rev, gen)
        } catch (err) {
          if (!stale(gen)) {
            const msg = (err as Error).message || 'Sync failed'
            patchData(source, (d) => ({ ...d, loadingLists: false, error: msg }))
          }
          break
        }
        if (stale(gen)) break
        let next = rt!.pending
        // If the poll only re-reported the revision we just applied, no second sync is needed.
        if (next !== null && state.data[source]?.revision === next) next = null
        rev = next
      }
    } finally {
      if (!stale(gen)) {
        rt!.running = false
        rt!.pending = null
      }
    }
  })()
}

async function syncSource(source: string, kind: 'chat' | 'ledger', targetRevision: string, gen: number): Promise<void> {
  if (kind === 'ledger') return syncLedger(source, targetRevision, gen)
  return syncChat(source, targetRevision, gen)
}

function writeDataCache(source: string, d: SourceData): Promise<void> {
  return idbSet(dataKey(source), {
    revision: d.revision,
    chats: d.chats,
    contacts: d.contacts,
    accounts: d.accounts,
    transactions: d.transactions,
    changesCursor: d.changesCursor,
  } satisfies CachedData)
}

function writeThreadCache(source: string, chatId: string, cached: CachedThreadData): Promise<void> {
  return idbSet(threadIdbKey(source, chatId), {
    revision: state.data[source]?.revision ?? null,
    messages: cached.messages,
    next: cached.next,
    prev: cached.prev,
  } satisfies CachedThread)
}

// ---------------------------------------------------------------------------
// Chat source sync

async function syncChat(source: string, targetRevision: string, gen: number): Promise<void> {
  const d0 = state.data[source] ?? emptySourceData()
  if (legacySources.has(source)) return legacyChatSync(source, targetRevision, gen)

  const initial = d0.chats === null || d0.contacts === null
  const needsCursor = d0.changesCursor === null
  if (initial || needsCursor) {
    // Take the head cursor BEFORE the initial load. Any change during the load is caught later.
    let head: string | null = null
    try {
      head = (await fetchChanges(source, null, 1)).cursor
    } catch (err) {
      if (isMissingEndpoint(err)) {
        legacySources.add(source)
        return legacyChatSync(source, targetRevision, gen)
      }
      throw err
    }
    if (stale(gen)) return
    if (initial) patchData(source, (d) => ({ ...d, loadingLists: true, error: null }))
    const [chatsRaw, contactsRaw] = await Promise.all([fetchChats(source), fetchContacts(source)])
    if (stale(gen)) return
    patchData(source, (d) => ({
      ...d,
      chats: reconcileList(d.chats, chatsRaw, (c) => c.id, sameChat),
      contacts: reconcileList(d.contacts, contactsRaw, (c) => c.id, sameContact),
      revision: targetRevision,
      changesCursor: head,
      loadingLists: false,
      error: null,
    }))
    const nd = state.data[source]!
    await writeDataCache(source, nd)
    if (stale(gen)) return
    // Migrating an old cache (lists existed but no cursor): refresh loaded threads in background.
    if (!initial) void revalidateLoadedThreads(source, gen)
    idle(() => prefetchTopChats(source), 250)
    return
  }

  // Incremental path: pull changes from the stored cursor.
  let cursor = d0.changesCursor
  let changes: Message[] = []
  let reset = false
  try {
    for (let i = 0; i < 200 && cursor !== null; i++) {
      if (stale(gen)) return
      const r = await fetchChanges(source, cursor, 1000)
      if (r.reset) {
        reset = true
        break
      }
      if (r.messages.length) changes = changes.concat(r.messages)
      if (!r.more || r.cursor === cursor) {
        cursor = r.cursor
        break
      }
      cursor = r.cursor
    }
  } catch (err) {
    if (isMissingEndpoint(err)) {
      legacySources.add(source)
      return legacyChatSync(source, targetRevision, gen)
    }
    throw err
  }
  if (stale(gen)) return
  if (reset) return resetChatSource(source, targetRevision, gen)

  const oldCursor = d0.changesCursor
  if (changes.length) await applySourceChanges(source, changes, gen)
  if (stale(gen)) return
  // Advance the cursor in memory and in the cache only after deltas reached memory + IndexedDB.
  if (cursor !== oldCursor) {
    patchData(source, (d) => ({ ...d, changesCursor: cursor }))
    await writeDataCache(source, state.data[source]!)
    if (stale(gen)) return
  }
  // Lists are refetched in the background and swapped atomically; nothing is blanked.
  const [chatsRaw, contactsRaw] = await Promise.all([fetchChats(source), fetchContacts(source)])
  if (stale(gen)) return
  patchData(source, (d) => ({
    ...d,
    chats: reconcileList(d.chats, chatsRaw, (c) => c.id, sameChat),
    contacts: reconcileList(d.contacts, contactsRaw, (c) => c.id, sameContact),
    revision: targetRevision,
    changesCursor: cursor,
    loadingLists: false,
    error: null,
  }))
  const nd = state.data[source]!
  await writeDataCache(source, nd)
  if (stale(gen)) return
  void revalidateFilteredThreads(source, gen)
}

/** Apply /api/changes messages to loaded threads and IndexedDB-cached threads. */
async function applySourceChanges(source: string, changes: Message[], gen: number): Promise<void> {
  const byChat = groupChangesByChat(changes)
  const d0 = state.data[source] ?? emptySourceData()

  // IDB writes first, so the cursor never advances ahead of the persisted cache.
  const cachedPrefix = threadIdbPrefix(source)
  let cachedKeys: Set<string> | null = null
  const idbWrites: Promise<void>[] = []
  for (const [chatId, list] of byChat) {
    if (stale(gen)) return
    const loaded = d0.threads[chatId]
    if (loaded && !hasChatFilter(loaded.filter)) {
      const next = applyChangesToThread(loaded, list)
      if (next !== loaded) idbWrites.push(writeThreadCache(source, chatId, toCachedThread(next)))
      continue
    }
    // Not loaded (or only loaded as a filtered query): update the cached thread if there is one.
    if (cachedKeys === null) {
      try {
        cachedKeys = new Set(await idbKeys(cachedPrefix))
      } catch {
        cachedKeys = new Set()
      }
    }
    if (stale(gen)) return
    const cacheKey = threadIdbKey(source, chatId)
    if (!cachedKeys.has(cacheKey)) continue
    const ct = await idbGet<CachedThread>(cacheKey)
    if (stale(gen)) return
    if (!ct || !Array.isArray(ct.messages)) continue
    const res = applyChangesToCachedThread({ messages: ct.messages, next: ct.next, prev: ct.prev }, list)
    if (res.changed) {
      idbWrites.push(
        idbSet(cacheKey, {
          revision: ct.revision,
          messages: res.thread.messages,
          next: res.thread.next,
          prev: res.thread.prev,
        } satisfies CachedThread)
      )
    }
  }
  if (idbWrites.length) await Promise.all(idbWrites)
  if (stale(gen)) return

  // Recompute the memory patch against the latest state (threads may have been hydrated meanwhile).
  const updates: Record<string, ChatThread> = {}
  patchData(source, (d) => {
    let changed = false
    for (const [chatId, list] of byChat) {
      const cur = d.threads[chatId]
      if (!cur || hasChatFilter(cur.filter)) continue
      const next = applyChangesToThread(cur, list)
      if (next !== cur) {
        updates[chatId] = next
        changed = true
      }
    }
    if (!changed) return d
    const threadErrors = { ...d.threadErrors }
    for (const key of Object.keys(updates)) threadErrors[key] = ''
    return { ...d, threads: { ...d.threads, ...updates }, threadErrors }
  })
}

async function resetChatSource(source: string, targetRevision: string, gen: number): Promise<void> {
  // Cursor is no longer valid. Keep showing the cache while reloading, then swap.
  let head: string | null = null
  try {
    head = (await fetchChanges(source, null, 1)).cursor
  } catch (err) {
    if (isMissingEndpoint(err)) {
      legacySources.add(source)
      return legacyChatSync(source, targetRevision, gen)
    }
    throw err
  }
  if (stale(gen)) return
  const d0 = state.data[source] ?? emptySourceData()
  const [chatsRaw, contactsRaw] = await Promise.all([fetchChats(source), fetchContacts(source)])
  if (stale(gen)) return

  const loadedUnfiltered = Object.entries(d0.threads).filter(([, t]) => !hasChatFilter(t.filter))
  const loadedChatIds = new Set(loadedUnfiltered.map(([chatId]) => chatId))
  const replacements: Record<string, ChatThread> = {}
  await Promise.all(
    loadedUnfiltered.map(async ([chatId, t]) => {
      try {
        const page = await fetchMessages({ source, chat_id: chatId, limit: t.filter ? 200 : 100 })
        replacements[chatId] = {
          ...threadFromInitialPage(page, false),
          chatId,
          loadedInitial: true,
        }
      } catch {
        /* keep the old thread for this chat */
      }
    })
  )
  if (stale(gen)) return

  // Drop stale cached threads for chats that are not loaded; refresh the loaded ones.
  const prefix = threadIdbPrefix(source)
  const writes: Promise<void>[] = []
  try {
    const keys = await idbKeys(prefix)
    for (const k of keys) {
      const chatId = k.slice(prefix.length)
      if (!loadedChatIds.has(chatId)) writes.push(idbDel(k))
    }
  } catch {
    /* best effort */
  }
  if (stale(gen)) return
  for (const [chatId, t] of Object.entries(replacements)) {
    writes.push(writeThreadCache(source, chatId, toCachedThread(t)))
  }
  if (writes.length) await Promise.all(writes)
  if (stale(gen)) return

  patchData(source, (d) => ({
    ...d,
    chats: reconcileList(d.chats, chatsRaw, (c) => c.id, sameChat),
    contacts: reconcileList(d.contacts, contactsRaw, (c) => c.id, sameContact),
    threads: { ...d.threads, ...replacements },
    revision: targetRevision,
    changesCursor: head,
    loadingLists: false,
    error: null,
  }))
  const nd = state.data[source]!
  await writeDataCache(source, nd)
  if (stale(gen)) return
  void revalidateFilteredThreads(source, gen)
  idle(() => prefetchTopChats(source), 250)
}

async function revalidateFilteredThreads(source: string, gen = epoch): Promise<void> {
  const d = state.data[source]
  if (!d) return
  const entries = Object.entries(d.threads).filter(([, t]) => hasChatFilter(t.filter))
  await Promise.all(
    entries.map(async ([key, t]) => {
      const tag = `frev:${source}:${key}`
      if (!begin(tag)) return
      try {
        const page = await fetchMessages({ ...fetchQueryFor(source, t.chatId ?? '', t.filter), limit: 200 })
        if (stale(gen)) return
        patchData(source, (dd) => {
          const cur = dd.threads[key]
          if (!cur) return dd
          const next: ChatThread = { ...threadFromInitialPage(page, false), chatId: cur.chatId, filter: cur.filter }
          return { ...dd, threads: { ...dd.threads, [key]: next }, threadErrors: { ...dd.threadErrors, [key]: '' } }
        })
      } catch {
        /* keep the old results; revalidate again on the next change */
      } finally {
        end(tag)
      }
    })
  )
}

/** Merge the newest page into a loaded thread (used for legacy backends and old-cache migration). */
async function revalidateLoadedThreads(source: string, gen = epoch): Promise<void> {
  const d = state.data[source]
  if (!d) return
  const entries = Object.entries(d.threads).filter(([, t]) => !hasChatFilter(t.filter))
  await Promise.all(
    entries.slice(0, 16).map(async ([chatId]) => {
      const tag = `lrev:${source}:${chatId}`
      if (!begin(tag)) return
      try {
        const page = await fetchMessages({ source, chat_id: chatId, limit: 100 })
        if (stale(gen)) return
        patchData(source, (dd) => {
          const cur = dd.threads[chatId]
          if (!cur) return dd
          const merged = sortNewestFirst(mergeMessages(cur.messages, page.messages))
          if (merged.length === cur.messages.length && merged.every((m, i) => m === cur.messages[i])) return dd
          const next: ChatThread = { ...cur, messages: merged, fromCache: false, loadedInitial: true }
          return { ...dd, threads: { ...dd.threads, [chatId]: next } }
        })
        const nt = state.data[source]?.threads[chatId]
        if (nt) void writeThreadCache(source, chatId, toCachedThread(nt))
      } catch {
        /* best effort */
      } finally {
        end(tag)
      }
    })
  )
}

/** Backend without /api/changes: background refetch lists + revalidate loaded threads, never blank. */
async function legacyChatSync(source: string, targetRevision: string, gen: number): Promise<void> {
  const d0 = state.data[source] ?? emptySourceData()
  if (d0.chats === null || d0.contacts === null) patchData(source, (d) => ({ ...d, loadingLists: true, error: null }))
  const [chatsRaw, contactsRaw] = await Promise.all([fetchChats(source), fetchContacts(source)])
  if (stale(gen)) return
  patchData(source, (d) => ({
    ...d,
    chats: reconcileList(d.chats, chatsRaw, (c) => c.id, sameChat),
    contacts: reconcileList(d.contacts, contactsRaw, (c) => c.id, sameContact),
    revision: targetRevision,
    changesCursor: null,
    loadingLists: false,
    error: null,
  }))
  const nd = state.data[source]!
  await writeDataCache(source, nd)
  if (stale(gen)) return
  void revalidateLoadedThreads(source, gen)
  idle(() => prefetchTopChats(source), 250)
}

// ---------------------------------------------------------------------------
// Ledger sync

async function syncLedger(source: string, targetRevision: string, gen: number): Promise<void> {
  const d0 = state.data[source] ?? emptySourceData()
  if (d0.accounts === null || d0.transactions === null) {
    patchData(source, (d) => ({ ...d, loadingLists: true, error: null }))
  }
  const [accountsRaw, transactionsRaw] = await Promise.all([fetchAccounts(source), fetchTransactions(source)])
  if (stale(gen)) return
  patchData(source, (d) => ({
    ...d,
    accounts: reconcileList(d.accounts, accountsRaw, (a) => a.id, sameAccount),
    transactions: reconcileList(d.transactions, transactionsRaw, (t) => t.key, sameTxn),
    revision: targetRevision,
    loadingLists: false,
    error: null,
    // balances are kept as-is (never blanked) and refreshed in the background below
  }))
  const nd = state.data[source]!
  await writeDataCache(source, nd)
  if (stale(gen)) return
  for (const accountId of Object.keys(nd.balances)) void refreshBalances(source, accountId)
}

async function refreshBalances(source: string, accountId: string): Promise<void> {
  const tag = `balances:${source}:${accountId}`
  if (!begin(tag)) return
  const gen = epoch
  try {
    const balances = await fetchBalances(source, accountId)
    if (stale(gen)) return
    patchData(source, (d) => {
      if (d.balances[accountId] === balances) return d
      return { ...d, balances: { ...d.balances, [accountId]: balances } }
    })
  } catch {
    /* keep the previous balances */
  } finally {
    end(tag)
  }
}

// ---------------------------------------------------------------------------
// Source access helpers

export function ensureSource(source: string): void {
  const src = state.sources.find((s) => s.name === source)
  if (!src) return
  const d = state.data[source]
  if (!d) {
    patchData(source, () => emptySourceData())
    requestSync(source, src.kind, src.revision)
    return
  }
  if (src.kind === 'chat') {
    if (d.chats === null || d.contacts === null || (!legacySources.has(source) && d.changesCursor === null)) {
      requestSync(source, src.kind, src.revision)
    }
  } else if (d.accounts === null || d.transactions === null) {
    requestSync(source, src.kind, src.revision)
  }
}

export function prefetchTopChats(source: string) {
  const d = state.data[source]
  if (!d?.chats) return
  const top = d.chats.slice(0, 4)
  void (async () => {
    for (const c of top) {
      if (state.data[source]?.threads[c.id]?.loadedInitial) continue
      await ensureThread(source, c.id)
    }
  })()
}

export function prefetchChat(source: string, chatId: string) {
  if (state.data[source]?.threads[chatId]?.loadedInitial) return
  void ensureThread(source, chatId)
}

// ---------------------------------------------------------------------------
// Threads

function fetchQueryFor(source: string, chatId: string, filter?: ChatFilter) {
  return {
    source,
    chat_id: chatId,
    q: filter?.q || undefined,
    kind: filter?.kind || undefined,
    sender_id: filter?.sender || undefined,
  }
}

function makeThread(
  page: { messages: Message[]; next: string | null; prev: string | null },
  chatId: string,
  filter: ChatFilter | undefined,
  fromCache: boolean
): ChatThread {
  return {
    ...threadFromInitialPage(page, fromCache),
    chatId,
    filter: activeFilterOf(filter),
    loadedInitial: true,
  }
}

function cachedToThread(ct: CachedThread, chatId: string): ChatThread {
  return {
    ...threadFromInitialPage({ messages: ct.messages, next: ct.next, prev: ct.prev }, true),
    chatId,
    loadedInitial: true,
  }
}

export async function ensureThread(
  source: string,
  chatId: string,
  filter?: ChatFilter,
  around?: string | null
): Promise<void> {
  const key = threadKey(chatId, filter)
  const filtered = hasChatFilter(filter)
  const existing = state.data[source]?.threads[key]
  const gen = epoch

  if (existing?.loadedInitial) {
    if (around && !existing.messages.some((m) => m.id === around)) {
      await loadAround(source, chatId, around, filter)
    } else if (!filtered && existing.fromCache && legacySources.has(source)) {
      // Older backend without /api/changes: stale cache gets a background revalidation.
      void revalidateSingleCachedThread(source, chatId, key)
    }
    return
  }

  const tag = `thread:${source}:${key}`
  if (!begin(tag)) return

  try {
    if (!filtered) {
      // Try IndexedDB cache first for an instant paint.
      const ct = await idbGet<CachedThread>(threadIdbKey(source, chatId))
      if (stale(gen)) return
      if (ct && Array.isArray(ct.messages) && ct.messages.length) {
        patchData(source, (d) => {
          if (d.threads[key]?.loadedInitial) return d
          return { ...d, threads: { ...d.threads, [key]: cachedToThread(ct, chatId) } }
        })
      }
    }

    const page = await fetchMessages({ ...fetchQueryFor(source, chatId, filter), limit: filtered ? 200 : 100 })
    if (stale(gen)) return
    let incoming = page.messages
    let mergeAllowed = true
    const startCur = state.data[source]?.threads[key]
    if (!filtered && startCur?.loadedInitial && startCur.fromCache && incoming.length && startCur.messages.length) {
      // Revalidation of a cached thread: bridge newest pages until they overlap the cached range,
      // so merging cannot leave a hole.
      const existingIds = new Set(startCur.messages.map((m) => m.id))
      let overlap = incoming.some((m) => existingIds.has(m.id))
      let cursor = page.next
      let pages = 0
      while (!overlap && cursor && pages < 50) {
        const older = await fetchMessages({ ...fetchQueryFor(source, chatId, filter), before: cursor, limit: 100 })
        if (stale(gen)) return
        if (!older.messages.length) {
          cursor = null
          break
        }
        incoming = incoming.concat(older.messages)
        cursor = older.next
        overlap = older.messages.some((m) => existingIds.has(m.id))
        pages++
      }
      if (!overlap && cursor !== null) mergeAllowed = false
    }

    patchData(source, (d) => {
      const cur = d.threads[key]
      if (cur?.loadedInitial) {
        if (!mergeAllowed) return d
        const merged = sortNewestFirst(mergeMessages(cur.messages, incoming))
        return {
          ...d,
          threads: { ...d.threads, [key]: { ...cur, messages: merged, fromCache: false, loadedInitial: true } },
          threadErrors: { ...d.threadErrors, [key]: '' },
        }
      }
      return {
        ...d,
        threads: {
          ...d.threads,
          [key]: makeThread({ messages: incoming, next: page.next, prev: page.prev }, chatId, filter, false),
        },
        threadErrors: { ...d.threadErrors, [key]: '' },
      }
    })
    const t = state.data[source]?.threads[key]
    if (t && !filtered) void writeThreadCache(source, chatId, toCachedThread(t))

    if (around) {
      await loadAround(source, chatId, around, filter)
    }
  } catch (err) {
    if (stale(gen)) return
    patchData(source, (d) => ({
      ...d,
      threadErrors: { ...d.threadErrors, [key]: (err as Error).message || 'Failed to load messages' },
    }))
  } finally {
    end(tag)
  }
}

async function revalidateSingleCachedThread(source: string, chatId: string, key: string) {
  const tag = `crev:${source}:${chatId}`
  if (!begin(tag)) return
  const gen = epoch
  try {
    const page = await fetchMessages({ source, chat_id: chatId, limit: 100 })
    if (stale(gen)) return
    patchData(source, (d) => {
      const cur = d.threads[key]
      if (!cur) return d
      const merged = sortNewestFirst(mergeMessages(cur.messages, page.messages))
      return { ...d, threads: { ...d.threads, [key]: { ...cur, messages: merged, fromCache: false, loadedInitial: true } } }
    })
    const nt = state.data[source]?.threads[key]
    if (nt) void writeThreadCache(source, chatId, toCachedThread(nt))
  } catch {
    /* keep cache */
  } finally {
    end(tag)
  }
}

export async function loadOlder(source: string, chatId: string, filter?: ChatFilter): Promise<void> {
  const key = threadKey(chatId, filter)
  const t = state.data[source]?.threads[key]
  if (!t || !t.next || t.loadingOlder || t.exhaustedOlder) return
  const tag = `older:${source}:${key}`
  if (!begin(tag)) return
  const gen = epoch
  patchData(source, (d) => ({
    ...d,
    threads: { ...d.threads, [key]: { ...t, loadingOlder: true } },
  }))
  try {
    const page = await fetchMessages({ ...fetchQueryFor(source, chatId, filter), before: t.next, limit: 100 })
    if (stale(gen)) return
    patchData(source, (d) => {
      const cur = d.threads[key]
      if (!cur) return d
      return { ...d, threads: { ...d.threads, [key]: applyOlderPage({ ...cur, loadingOlder: false }, page) } }
    })
    const nt = state.data[source]?.threads[key]
    if (nt && !hasChatFilter(filter)) void writeThreadCache(source, chatId, toCachedThread(nt))
  } catch (err) {
    if (stale(gen)) return
    patchData(source, (d) => ({
      ...d,
      threadErrors: { ...d.threadErrors, [key]: (err as Error).message || 'Failed to load older messages' },
      threads: d.threads[key] ? { ...d.threads, [key]: { ...d.threads[key]!, loadingOlder: false } } : d.threads,
    }))
  } finally {
    end(tag)
  }
}

export async function loadNewer(source: string, chatId: string, filter?: ChatFilter): Promise<void> {
  const key = threadKey(chatId, filter)
  const t = state.data[source]?.threads[key]
  if (!t || !t.prev || t.loadingNewer || t.exhaustedNewer) return
  const tag = `newer:${source}:${key}`
  if (!begin(tag)) return
  const gen = epoch
  patchData(source, (d) => ({ ...d, threads: { ...d.threads, [key]: { ...t, loadingNewer: true } } }))
  try {
    const page = await fetchMessages({ ...fetchQueryFor(source, chatId, filter), after: t.prev, limit: 100 })
    if (stale(gen)) return
    patchData(source, (d) => {
      const cur = d.threads[key]
      if (!cur) return d
      return { ...d, threads: { ...d.threads, [key]: applyNewerPage({ ...cur, loadingNewer: false }, page) } }
    })
    const nt = state.data[source]?.threads[key]
    if (nt && !hasChatFilter(filter)) void writeThreadCache(source, chatId, toCachedThread(nt))
  } catch (err) {
    if (stale(gen)) return
    patchData(source, (d) => ({
      ...d,
      threadErrors: { ...d.threadErrors, [key]: (err as Error).message || 'Failed to load newer messages' },
      threads: d.threads[key] ? { ...d.threads, [key]: { ...d.threads[key]!, loadingNewer: false } } : d.threads,
    }))
  } finally {
    end(tag)
  }
}

export async function loadAround(source: string, chatId: string, messageId: string, filter?: ChatFilter): Promise<void> {
  const key = threadKey(chatId, filter)
  const tag = `around:${source}:${key}:${messageId}`
  if (!begin(tag)) return
  const gen = epoch
  try {
    const page = await fetchMessages({ ...fetchQueryFor(source, chatId, filter), around: messageId, limit: 80 })
    if (stale(gen)) return
    patchData(source, (d) => {
      const cur = d.threads[key]
      if (!cur) {
        return {
          ...d,
          threads: { ...d.threads, [key]: makeThread(page, chatId, filter, false) },
        }
      }
      return { ...d, threads: { ...d.threads, [key]: applyAroundPage(cur, page) } }
    })
  } catch (err) {
    if (stale(gen)) return
    patchData(source, (d) => ({
      ...d,
      threadErrors: { ...d.threadErrors, [key]: (err as Error).message || 'Failed to jump to message' },
    }))
  } finally {
    end(tag)
  }
}

/** Merge extra messages (for example reply/edit targets fetched by id) into a loaded thread. */
export function mergeThreadMessages(source: string, chatId: string, filter: ChatFilter | undefined, extra: Message[]) {
  if (!extra.length) return
  const key = threadKey(chatId, filter)
  patchData(source, (d) => {
    const cur = d.threads[key]
    if (!cur) return d
    const merged = sortNewestFirst(mergeMessages(cur.messages, extra))
    if (merged.length === cur.messages.length && merged.every((m, i) => m === cur.messages[i])) return d
    return { ...d, threads: { ...d.threads, [key]: { ...cur, messages: merged } } }
  })
  const t = state.data[source]?.threads[key]
  if (t && !hasChatFilter(filter)) void writeThreadCache(source, chatId, toCachedThread(t))
}

export async function ensureBalances(source: string, accountId: string): Promise<void> {
  const d = state.data[source]
  if (!d) return
  if (d.balances[accountId]) return
  await refreshBalances(source, accountId)
}

export function invalidateSourceData(source: string) {
  patchData(source, () => emptySourceData())
}

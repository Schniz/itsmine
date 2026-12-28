// Pure incremental-sync helpers: apply /api/changes deltas to threads, cached threads and lists.
import { sortNewestFirst, type ChatThread } from './messages'
import type { Account, Chat, Contact, MediaInfo, Message, Txn } from './types'

export type CachedThreadData = {
  messages: Message[]
  next: string | null
  prev: string | null
}

function sameMedia(a: MediaInfo | null, b: MediaInfo | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.mime === b.mime && a.file_name === b.file_name && a.size === b.size
}

export function sameMessage(a: Message, b: Message): boolean {
  return (
    a.id === b.id &&
    a.chat_id === b.chat_id &&
    a.chat_name === b.chat_name &&
    a.sender_id === b.sender_id &&
    a.sender_name === b.sender_name &&
    a.from_me === b.from_me &&
    a.timestamp_s === b.timestamp_s &&
    a.kind === b.kind &&
    a.text === b.text &&
    a.target_id === b.target_id &&
    sameMedia(a.media, b.media)
  )
}

/** Newest-first order used by the thread sort: timestamp desc, id desc (matches sortNewestFirst). */
export function comesBeforeNewestFirst(a: Message, b: Message): boolean {
  if (a.timestamp_s !== b.timestamp_s) return a.timestamp_s > b.timestamp_s
  return a.id.localeCompare(b.id) > 0
}

export function groupChangesByChat(messages: Message[]): Map<string, Message[]> {
  const out = new Map<string, Message[]>()
  for (const m of messages) {
    const arr = out.get(m.chat_id)
    if (arr) arr.push(m)
    else out.set(m.chat_id, [m])
  }
  return out
}

/**
 * Upsert changed messages into a loaded thread, keeping the loaded window contiguous:
 * - messages inside the window are upserted (media updates replace the object);
 * - messages newer than the window are added only when there is no known newer gap (prev === null);
 * - messages older than the window are added only when there is no known older gap (next === null).
 * Returns the same thread object when nothing changed.
 */
export function applyChangesToThread(t: ChatThread, incoming: Message[]): ChatThread {
  if (!incoming.length) return t
  const byId = new Map<string, Message>()
  for (const m of t.messages) byId.set(m.id, m)
  let changed = false
  const empty = t.messages.length === 0
  const newest = t.messages[0]
  const oldest = t.messages[t.messages.length - 1]
  const atHead = t.prev === null
  const atTail = t.next === null
  for (const m of incoming) {
    const existing = byId.get(m.id)
    if (existing) {
      if (!sameMessage(existing, m)) {
        byId.set(m.id, m)
        changed = true
      }
      continue
    }
    if (empty) {
      if (atHead && atTail) {
        byId.set(m.id, m)
        changed = true
      }
      continue
    }
    if (comesBeforeNewestFirst(m, newest!)) {
      if (atHead) {
        byId.set(m.id, m)
        changed = true
      }
      continue
    }
    if (comesBeforeNewestFirst(oldest!, m)) {
      if (atTail) {
        byId.set(m.id, m)
        changed = true
      }
      continue
    }
    // Falls between the oldest and newest loaded messages: the window is contiguous here.
    byId.set(m.id, m)
    changed = true
  }
  if (!changed) return t
  return { ...t, messages: sortNewestFirst([...byId.values()]) }
}

/** Newest `maxCached` messages and the cursor for anything dropped older than them. */
export function toCachedThread(t: ChatThread, maxCached = 200): CachedThreadData {
  let messages = t.messages
  let next = t.next
  if (messages.length > maxCached) {
    messages = messages.slice(0, maxCached)
    next = messages[messages.length - 1]!.id
  }
  return { messages, next, prev: t.prev }
}

/** Apply deltas to a thread persisted in IndexedDB. Never grows past `maxCached`. */
export function applyChangesToCachedThread(
  cached: CachedThreadData,
  incoming: Message[],
  maxCached = 200
): { thread: CachedThreadData; changed: boolean } {
  if (!incoming.length) return { thread: cached, changed: false }
  const base: ChatThread = {
    messages: cached.messages,
    next: cached.next,
    prev: cached.prev,
    loadedInitial: true,
    loadingOlder: false,
    loadingNewer: false,
    exhaustedOlder: cached.next === null,
    exhaustedNewer: cached.prev === null,
    fromCache: true,
  }
  const nextT = applyChangesToThread(base, incoming)
  if (nextT === base) return { thread: cached, changed: false }
  const out = toCachedThread(nextT, maxCached)
  if (out.messages === cached.messages && out.next === cached.next && out.prev === cached.prev) {
    return { thread: cached, changed: false }
  }
  return { thread: out, changed: true }
}

/** Reuse unchanged items from `prev` so row identity (and memoization) survives a background refetch. */
export function reconcileList<T>(
  prev: T[] | null,
  next: T[],
  key: (item: T) => string,
  equal: (a: T, b: T) => boolean
): T[] {
  if (!prev) return next
  const byKey = new Map<string, T>()
  for (const item of prev) byKey.set(key(item), item)
  let changed = next.length !== prev.length
  const out: T[] = new Array(next.length)
  for (let i = 0; i < next.length; i++) {
    const item = next[i]!
    const old = byKey.get(key(item))
    if (old && equal(old, item)) {
      out[i] = old
    } else {
      out[i] = item
      changed = true
    }
    if (prev[i] !== out[i]) changed = true
  }
  if (!changed) return prev
  return out
}

export function sameChat(a: Chat, b: Chat): boolean {
  if (
    a.id !== b.id ||
    a.name !== b.name ||
    a.is_group !== b.is_group ||
    a.last_message_s !== b.last_message_s ||
    a.message_count !== b.message_count
  ) {
    return false
  }
  const pa = a.preview
  const pb = b.preview
  if (pa === pb) return true
  if (!pa || !pb) return false
  return pa.text === pb.text && pa.kind === pb.kind && pa.sender_name === pb.sender_name && pa.from_me === pb.from_me
}

export function sameContact(a: Contact, b: Contact): boolean {
  return a.id === b.id && a.name === b.name && a.push_name === b.push_name
}

export function sameAccount(a: Account, b: Account): boolean {
  if (a.id !== b.id || a.institution !== b.institution || a.currency !== b.currency) return false
  const x = a.balance
  const y = b.balance
  if (x === y) return true
  if (!x || !y) return false
  return x.amount === y.amount && x.currency === y.currency && x.read_at_s === y.read_at_s && x.stated_date === y.stated_date
}

export function sameTxn(a: Txn, b: Txn): boolean {
  if (
    a.key !== b.key ||
    a.account_id !== b.account_id ||
    a.institution !== b.institution ||
    a.date !== b.date ||
    a.processed_date !== b.processed_date ||
    a.original_amount !== b.original_amount ||
    a.original_currency !== b.original_currency ||
    a.amount !== b.amount ||
    a.currency !== b.currency ||
    a.description !== b.description ||
    a.memo !== b.memo ||
    a.status !== b.status ||
    a.kind !== b.kind ||
    a.identifier !== b.identifier ||
    a.category !== b.category
  ) {
    return false
  }
  const ia = a.installment
  const ib = b.installment
  if (ia === ib) return true
  if (!ia || !ib) return false
  return ia.number === ib.number && ia.total === ib.total
}

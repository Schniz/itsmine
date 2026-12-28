// Folding reactions / edits / revokes into their target message, and thread paging helpers.
import type { Message } from './types'
import { dayKey, formatDayLabel } from './format'

export const EVENT_KINDS = new Set(['reaction', 'edit', 'revoke'])

export function isEventKind(kind: string): boolean {
  return EVENT_KINDS.has(kind)
}

export type FoldedReaction = {
  emoji: string
  entries: Message[]
}

export type FoldedEvent = {
  /** The message that holds the folded event (inspectable in message detail). */
  message: Message
  kind: 'reaction' | 'edit' | 'revoke' | 'reply'
}

export type DisplayItem =
  | {
      type: 'message'
      message: Message
      /** Latest edit text, when edits exist. */
      edits: Message[]
      reactions: FoldedReaction[]
      revoke: Message | null
      reply: Message | null
      replyTargetId: string
      /** Chronological event messages folded into this item. */
      folded: FoldedEvent[]
    }
  | {
      type: 'orphan'
      message: Message
      /** true when a reaction/edit/revoke has no target in the loaded messages. */
      eventKind: string
    }

export type FoldResult = {
  items: DisplayItem[]
  byId: Map<string, Message>
  foldedIds: Set<string>
}

function sortChronological(a: Message, b: Message): number {
  return a.timestamp_s - b.timestamp_s || a.id.localeCompare(b.id)
}

/** Fold event rows and reply targets into the messages they point at. Input order is irrelevant. */
export function foldMessages(messages: Message[]): FoldResult {
  const byId = new Map<string, Message>()
  for (const m of messages) byId.set(m.id, m)

  // Deterministic chronological order for events targeting the same message.
  const sorted = [...messages].sort(sortChronological)

  type Acc = Extract<DisplayItem, { type: 'message' }>
  const items: DisplayItem[] = []
  const accById = new Map<string, Acc>()
  const foldedIds = new Set<string>()

  // First pass: base messages (everything that is not reaction/edit/revoke).
  for (const m of sorted) {
    if (isEventKind(m.kind)) continue
    const acc: Acc = {
      type: 'message',
      message: m,
      edits: [],
      reactions: [],
      revoke: null,
      reply: null,
      replyTargetId: '',
      folded: [],
    }
    accById.set(m.id, acc)
    items.push(acc)
  }

  // Second pass: events fold into a base message when present; else orphan rows stay visible.
  for (const m of sorted) {
    if (!isEventKind(m.kind)) continue
    const target = m.target_id ? accById.get(m.target_id) : undefined
    if (!target) {
      items.push({ type: 'orphan', message: m, eventKind: m.kind })
      continue
    }
    foldedIds.add(m.id)
    if (m.kind === 'reaction') {
      const emoji = m.text || '•'
      let group = target.reactions.find((r) => r.emoji === emoji)
      if (!group) {
        group = { emoji, entries: [] }
        target.reactions.push(group)
      }
      group.entries.push(m)
      target.folded.push({ message: m, kind: 'reaction' })
    } else if (m.kind === 'edit') {
      target.edits.push(m)
      target.folded.push({ message: m, kind: 'edit' })
    } else if (m.kind === 'revoke') {
      target.revoke = m
      target.folded.push({ message: m, kind: 'revoke' })
    }
  }

  // Third pass: replies (target_id on a base message that points at another base message).
  for (const item of items) {
    if (item.type !== 'message') continue
    const m = item.message
    if (!m.target_id) continue
    const target = accById.get(m.target_id)
    if (target) {
      item.reply = target.message
      item.replyTargetId = m.target_id
    } else if (byId.has(m.target_id)) {
      // Points at a folded event (odd, but reachable)
      item.replyTargetId = m.target_id
    } else {
      item.replyTargetId = m.target_id
    }
  }

  // Folded events are not items. Replies are normal items.
  items.sort((a, b) => sortChronological(a.message, b.message))
  return { items, byId, foldedIds }
}

/** The text shown for a message after applying the latest edit. */
export function displayText(item: Extract<DisplayItem, { type: 'message' }>): string {
  if (item.edits.length) {
    const sorted = [...item.edits].sort(sortChronological)
    return sorted[sorted.length - 1]!.text
  }
  return item.message.text
}

export function isRevoked(item: Extract<DisplayItem, { type: 'message' }>): boolean {
  return item.revoke !== null
}

export function hasEdits(item: Extract<DisplayItem, { type: 'message' }>): boolean {
  return item.edits.length > 0
}

export type DayGroup = {
  key: string
  label: string
  items: DisplayItem[]
}

export function groupItemsByDay(items: DisplayItem[], nowSeconds: number): DayGroup[] {
  const groups: DayGroup[] = []
  let current: DayGroup | null = null
  for (const item of items) {
    const key = dayKey(item.message.timestamp_s)
    if (!current || current.key !== key) {
      current = { key, label: formatDayLabel(item.message.timestamp_s, nowSeconds), items: [] }
      groups.push(current)
    }
    current.items.push(item)
  }
  return groups
}

// ---------------------------------------------------------------------------
// Thread pages

export type ThreadFilter = { q: string; kind: string; sender: string }

export type ChatThread = {
  /** Chat this thread belongs to (unfiltered and filtered threads both know it). */
  chatId?: string
  /** Present only when this is a filtered thread (q/kind/sender set). */
  filter?: ThreadFilter
  messages: Message[] // newest first
  next: string | null // before cursor, older
  prev: string | null // after cursor, newer
  loadedInitial: boolean
  loadingOlder: boolean
  loadingNewer: boolean
  exhaustedOlder: boolean
  exhaustedNewer: boolean
  fromCache: boolean
}

export function emptyThread(): ChatThread {
  return {
    messages: [],
    next: null,
    prev: null,
    loadedInitial: false,
    loadingOlder: false,
    loadingNewer: false,
    exhaustedOlder: false,
    exhaustedNewer: false,
    fromCache: false,
  }
}

export function sortNewestFirst(messages: Message[]): Message[] {
  return [...messages].sort((a, b) => b.timestamp_s - a.timestamp_s || b.id.localeCompare(a.id))
}

/** Merge message lists, deduplicating by id. Order is newest first. */
export function mergeMessages(a: Message[], b: Message[]): Message[] {
  const map = new Map<string, Message>()
  for (const m of a) map.set(m.id, m)
  for (const m of b) map.set(m.id, m)
  return sortNewestFirst([...map.values()])
}

export function threadFromInitialPage(page: { messages: Message[]; next: string | null; prev: string | null }, fromCache = false): ChatThread {
  return {
    messages: sortNewestFirst(page.messages),
    next: page.next,
    prev: page.prev,
    loadedInitial: true,
    loadingOlder: false,
    loadingNewer: false,
    exhaustedOlder: page.next === null,
    exhaustedNewer: page.prev === null,
    fromCache,
  }
}

export function applyOlderPage(t: ChatThread, page: { messages: Message[]; next: string | null; prev: string | null }): ChatThread {
  const messages = mergeMessages(t.messages, page.messages)
  return {
    ...t,
    messages,
    // Loading older never moves the newer boundary: keep prev/exhaustedNewer as they were.
    next: page.next,
    loadingOlder: false,
    exhaustedOlder: page.next === null,
  }
}

export function applyNewerPage(t: ChatThread, page: { messages: Message[]; next: string | null; prev: string | null }): ChatThread {
  const messages = mergeMessages(t.messages, page.messages)
  return {
    ...t,
    messages,
    // Loading newer never moves the older boundary: keep next/exhaustedOlder as they were.
    prev: page.prev,
    loadingNewer: false,
    exhaustedNewer: page.prev === null,
  }
}

export function applyAroundPage(t: ChatThread, page: { messages: Message[]; next: string | null; prev: string | null }): ChatThread {
  const messages = mergeMessages(t.messages, page.messages)
  return {
    ...t,
    messages,
    next: page.next,
    prev: page.prev,
    loadedInitial: true,
    loadingOlder: false,
    loadingNewer: false,
    exhaustedOlder: page.next === null,
    exhaustedNewer: page.prev === null,
  }
}

import { describe, expect, test } from 'bun:test'
import {
  applyChangesToCachedThread,
  applyChangesToThread,
  comesBeforeNewestFirst,
  groupChangesByChat,
  reconcileList,
  sameAccount,
  sameChat,
  sameContact,
  sameMessage,
  sameTxn,
  toCachedThread,
} from '../src/lib/sync'
import { threadFromInitialPage, type ChatThread } from '../src/lib/messages'
import type { Account, Chat, Contact, Message, Txn } from '../src/lib/types'

function msg(partial: Partial<Message> & { id: string; timestamp_s: number }): Message {
  return {
    chat_id: 'c1',
    chat_name: 'Chat',
    sender_id: 's1',
    sender_name: 'Sender',
    from_me: false,
    kind: 'text',
    text: '',
    target_id: '',
    media: null,
    ...partial,
  }
}

function thread(partial: Partial<ChatThread> & { messages: Message[] }): ChatThread {
  const base = threadFromInitialPage({ messages: partial.messages, next: null, prev: null }, false)
  return { chatId: 'c1', ...base, ...partial }
}

describe('applyChangesToThread', () => {
  test('inserts a new message at the head when at head (prev === null)', () => {
    const a = msg({ id: 'a', timestamp_s: 100 })
    const b = msg({ id: 'b', timestamp_s: 200 })
    const t = thread({ messages: [b, a], next: 'old-cursor', prev: null })
    const nt = applyChangesToThread(t, [msg({ id: 'c', timestamp_s: 300, text: 'new' })])
    expect(nt.messages.map((m) => m.id)).toEqual(['c', 'b', 'a'])
    expect(nt.next).toBe('old-cursor')
    expect(nt.prev).toBeNull()
  })

  test('does not create a hole for new messages when a newer gap exists (prev !== null)', () => {
    const a = msg({ id: 'a', timestamp_s: 100 })
    const b = msg({ id: 'b', timestamp_s: 200 })
    const t = thread({ messages: [b, a], next: 'old-cursor', prev: 'newer-cursor' })
    const nt = applyChangesToThread(t, [msg({ id: 'c', timestamp_s: 300 })])
    expect(nt).toBe(t)
    expect(nt.messages.map((m) => m.id)).toEqual(['b', 'a'])
  })

  test('does not create a hole for backfilled old messages when an older gap exists (next !== null)', () => {
    const a = msg({ id: 'a', timestamp_s: 100 })
    const b = msg({ id: 'b', timestamp_s: 200 })
    const t = thread({ messages: [b, a], next: 'old-cursor', prev: null })
    const nt = applyChangesToThread(t, [msg({ id: 'old', timestamp_s: 50 })])
    expect(nt).toBe(t)
  })

  test('adds backfilled old messages when the older side is exhausted (next === null)', () => {
    const a = msg({ id: 'a', timestamp_s: 100 })
    const b = msg({ id: 'b', timestamp_s: 200 })
    const t = thread({ messages: [b, a], next: null, prev: null })
    const nt = applyChangesToThread(t, [msg({ id: 'old', timestamp_s: 50 })])
    expect(nt.messages.map((m) => m.id)).toEqual(['b', 'a', 'old'])
  })

  test('upserts messages that fall inside the loaded window', () => {
    const a = msg({ id: 'a', timestamp_s: 100 })
    const b = msg({ id: 'b', timestamp_s: 200 })
    const c = msg({ id: 'c', timestamp_s: 300 })
    const t = thread({ messages: [c, b, a], next: 'n', prev: 'p' })
    const mid = msg({ id: 'mid', timestamp_s: 150, text: 'hello' })
    const nt = applyChangesToThread(t, [mid])
    expect(nt.messages.map((m) => m.id)).toEqual(['c', 'b', 'mid', 'a'])
  })

  test('media updates replace the message object and keep others identical', () => {
    const a = msg({ id: 'a', timestamp_s: 100 })
    const b = msg({ id: 'b', timestamp_s: 200, kind: 'image', media: null })
    const c = msg({ id: 'c', timestamp_s: 300 })
    const t = thread({ messages: [c, b, a] })
    const updated = msg({
      id: 'b',
      timestamp_s: 200,
      kind: 'image',
      media: { mime: 'image/png', file_name: 'x.png', size: 10 },
    })
    const nt = applyChangesToThread(t, [updated])
    expect(nt).not.toBe(t)
    expect(nt.messages[1]).toBe(updated)
    expect(nt.messages[0]).toBe(c)
    expect(nt.messages[2]).toBe(a)
  })

  test('returns the same thread when nothing changed (identity preserved)', () => {
    const a = msg({ id: 'a', timestamp_s: 100 })
    const t = thread({ messages: [a] })
    const same = msg({ id: 'a', timestamp_s: 100 })
    expect(applyChangesToThread(t, [same])).toBe(t)
    expect(applyChangesToThread(t, [])).toBe(t)
    // older backfill skipped also leaves identity
    const gapped = thread({ messages: [a], next: 'n' })
    expect(applyChangesToThread(gapped, [msg({ id: 'x', timestamp_s: 1 })])).toBe(gapped)
  })

  test('replaying the same changes is idempotent', () => {
    const base = thread({ messages: [msg({ id: 'a', timestamp_s: 100 })] })
    const changes = [msg({ id: 'b', timestamp_s: 200 }), msg({ id: 'a', timestamp_s: 100 })]
    const once = applyChangesToThread(base, changes)
    const twice = applyChangesToThread(once, changes)
    expect(twice).toBe(once)
    expect(twice.messages.map((m) => m.id)).toEqual(['b', 'a'])
  })

  test('same-timestamp ordering follows newest-first id order', () => {
    const a = msg({ id: 'a', timestamp_s: 100 })
    const b = msg({ id: 'b', timestamp_s: 100 })
    expect(comesBeforeNewestFirst(b, a)).toBe(true)
    const t = thread({ messages: [a] })
    const nt = applyChangesToThread(t, [b])
    expect(nt.messages.map((m) => m.id)).toEqual(['b', 'a'])
  })

  test('empty exhausted thread accepts messages; empty thread with gaps rejects them', () => {
    const m = msg({ id: 'a', timestamp_s: 100 })
    const open = thread({ messages: [], next: null, prev: null })
    expect(applyChangesToThread(open, [m]).messages.map((x) => x.id)).toEqual(['a'])
    const gapped = thread({ messages: [], next: 'n', prev: 'p' })
    expect(applyChangesToThread(gapped, [m])).toBe(gapped)
  })
})

describe('cached threads', () => {
  test('applies changes and caps at maxCached, adjusting the older cursor', () => {
    const cached = {
      messages: [msg({ id: 'c', timestamp_s: 300 }), msg({ id: 'b', timestamp_s: 200 })],
      next: 'older-cursor',
      prev: null,
    }
    const res = applyChangesToCachedThread(cached, [msg({ id: 'd', timestamp_s: 400 })], 2)
    expect(res.changed).toBe(true)
    expect(res.thread.messages.map((m) => m.id)).toEqual(['d', 'c'])
    expect(res.thread.next).toBe('c')
    expect(res.thread.prev).toBeNull()
  })

  test('does not cap when under limit and keeps cursors', () => {
    const cached = { messages: [msg({ id: 'b', timestamp_s: 200 })], next: null, prev: null }
    const res = applyChangesToCachedThread(cached, [msg({ id: 'c', timestamp_s: 300 }), msg({ id: 'a', timestamp_s: 100 })], 200)
    expect(res.thread.messages.map((m) => m.id)).toEqual(['c', 'b', 'a'])
    expect(res.thread.next).toBeNull()
  })

  test('skips backfill older than a cached window that still has an older cursor', () => {
    const cached = { messages: [msg({ id: 'b', timestamp_s: 200 })], next: 'older-cursor', prev: null }
    const res = applyChangesToCachedThread(cached, [msg({ id: 'old', timestamp_s: 50 })], 200)
    expect(res.changed).toBe(false)
    expect(res.thread).toBe(cached)
  })

  test('applies backfill when the cached window had no older cursor', () => {
    const cached = { messages: [msg({ id: 'b', timestamp_s: 200 })], next: null, prev: null }
    const res = applyChangesToCachedThread(cached, [msg({ id: 'old', timestamp_s: 50 })], 200)
    expect(res.changed).toBe(true)
    expect(res.thread.messages.map((m) => m.id)).toEqual(['b', 'old'])
  })

  test('toCachedThread slices newest 200 and points next at the last kept', () => {
    const many = Array.from({ length: 205 }, (_, i) => msg({ id: `m${String(205 - i).padStart(3, '0')}`, timestamp_s: 1000 - i }))
    const t = thread({ messages: many, next: null, prev: null })
    const c = toCachedThread(t)
    expect(c.messages).toHaveLength(200)
    expect(c.messages[0]!.id).toBe(many[0]!.id)
    expect(c.next).toBe(c.messages[199]!.id)
    expect(c.prev).toBeNull()
  })
})

describe('grouping and equality', () => {
  test('groups changes by chat id', () => {
    const a = msg({ id: 'a', timestamp_s: 1, chat_id: 'x' })
    const b = msg({ id: 'b', timestamp_s: 2, chat_id: 'y' })
    const c = msg({ id: 'c', timestamp_s: 3, chat_id: 'x' })
    const map = groupChangesByChat([a, b, c])
    expect([...map.keys()]).toEqual(['x', 'y'])
    expect(map.get('x')!.map((m) => m.id)).toEqual(['a', 'c'])
  })

  test('sameMessage compares all fields and media', () => {
    const a = msg({ id: 'a', timestamp_s: 1, media: { mime: 'image/png', file_name: 'x', size: 1 } })
    expect(sameMessage(a, { ...a })).toBe(true)
    expect(sameMessage(a, { ...a, text: 'changed' })).toBe(false)
    expect(sameMessage(a, { ...a, media: { mime: 'image/png', file_name: 'x', size: 2 } })).toBe(false)
  })

  test('reconcileList reuses unchanged items and returns prev when identical', () => {
    const chat = (id: string, count: number): Chat => ({
      id,
      name: id,
      is_group: false,
      last_message_s: count,
      message_count: count,
      preview: null,
    })
    const prev = [chat('a', 1), chat('b', 2)]
    const sameNext = [chat('a', 1), chat('b', 2)]
    const out = reconcileList(prev, sameNext, (c) => c.id, sameChat)
    expect(out).toBe(prev)
    expect(out[0]).toBe(prev[0])

    const changedNext = [chat('a', 1), chat('b', 3), chat('c', 4)]
    const out2 = reconcileList(prev, changedNext, (c) => c.id, sameChat)
    expect(out2).not.toBe(prev)
    expect(out2[0]).toBe(prev[0])
    expect(out2[1]).toBe(changedNext[1])
    expect(out2[2]).toBe(changedNext[2])
  })

  test('contact/account/txn equality', () => {
    const c: Contact = { id: '1', name: 'A', push_name: 'a' }
    expect(sameContact(c, { ...c })).toBe(true)
    expect(sameContact(c, { ...c, push_name: 'b' })).toBe(false)
    const acct: Account = {
      id: 'a',
      institution: 'Bank',
      currency: 'ILS',
      balance: { amount: '1', currency: 'ILS', read_at_s: 1, stated_date: null },
    }
    expect(sameAccount(acct, { ...acct, balance: { ...acct.balance! } })).toBe(true)
    expect(sameAccount(acct, { ...acct, balance: { ...acct.balance!, amount: '2' } })).toBe(false)
    const txn: Txn = {
      key: 'k',
      account_id: 'a',
      institution: 'Bank',
      date: '2026-01-01',
      processed_date: '2026-01-02',
      original_amount: '-1',
      original_currency: 'ILS',
      amount: '-1',
      currency: 'ILS',
      description: 'D',
      memo: '',
      status: 'completed',
      kind: 'normal',
      installment: null,
      identifier: '',
      category: 'Other',
    }
    expect(sameTxn(txn, { ...txn })).toBe(true)
    expect(sameTxn(txn, { ...txn, status: 'pending' })).toBe(false)
    expect(sameTxn(txn, { ...txn, installment: { number: 1, total: 2 } })).toBe(false)
  })
})

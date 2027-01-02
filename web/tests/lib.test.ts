import { describe, expect, test } from 'bun:test'
import { addDecimals, absDecimal, decimalToString, formatMoney, groupDigits, parseDecimal, sumByCurrency, sumDecimals } from '../src/lib/decimal'
import { highlightSegments, isSafeHttpUrl, previewForMessage, singleLine, snippetAround, tokenizeLinks } from '../src/lib/text'
import { formatBytes, formatDateString, formatDayLabel, formatRelative, hueFor, initials, monthLabel, recencyBucket, truncate } from '../src/lib/format'
import { applyOlderPage, applyNewerPage, applyAroundPage, displayText, foldMessages, groupItemsByDay, mergeMessages, sortNewestFirst, threadFromInitialPage } from '../src/lib/messages'
import { EMPTY_FILTERS, activeFilterCount, categoryLabel, categoryToken, describeFilters, filterTransactions, groupTransactions, hasActiveFilters, transactionFacets, UNCATEGORIZED } from '../src/lib/transactions'
import { defaultUrlForSource, parseRoute, routeToUrl } from '../src/lib/router'
import { base64ToBytes, bytesToBase64, bytesToHex, hexDumpLines, hexDumpText } from '../src/lib/hex'
import { computeRowTop, ensureScrollForRow, layoutGroups, reachedEnd, visibleWindow } from '../src/lib/virtual'
import { SHORTCUT_SECTIONS, plainKeys } from '../src/lib/shortcuts'
import type { Message, Txn } from '../src/lib/types'

describe('decimal', () => {
  test('parses and normalizes', () => {
    expect(parseDecimal('12.3400')).toEqual({ negative: false, int: '12', frac: '34' })
    expect(parseDecimal('-0.00')).toEqual({ negative: false, int: '0', frac: '' })
    expect(parseDecimal('  -0012.5 ')).toEqual({ negative: true, int: '12', frac: '5' })
    expect(parseDecimal('abc')).toBeNull()
    expect(decimalToString({ negative: true, int: '0', frac: '' })).toBe('0')
  })

  test('adds exactly, no float drift', () => {
    expect(addDecimals('0.1', '0.2')).toBe('0.3')
    expect(addDecimals('999999999999999999.99', '0.01')).toBe('1000000000000000000')
    expect(addDecimals('-10.50', '3.25')).toBe('-7.25')
    expect(addDecimals('3.25', '-10.50')).toBe('-7.25')
    expect(addDecimals('-1', '1')).toBe('0')
    expect(addDecimals('0.005', '-0.01')).toBe('-0.005')
    expect(sumDecimals(['-1.10', '2.20', '-0.10'])).toBe('1')
  })

  test('sums by currency', () => {
    const totals = sumByCurrency([
      { amount: '-10.00', currency: 'ILS' },
      { amount: '25.50', currency: 'USD' },
      { amount: '-2.50', currency: 'ILS' },
      { amount: '0.10', currency: 'USD' },
    ])
    expect(totals).toEqual([
      { currency: 'ILS', amount: '-12.5' },
      { currency: 'USD', amount: '25.6' },
    ])
  })

  test('formats money exactly', () => {
    expect(formatMoney('-2310.5', 'ILS')).toBe('-₪2,310.50')
    expect(formatMoney('1234567.891', 'USD')).toBe('$1,234,567.891')
    expect(formatMoney('0', 'JPY', 0)).toBe('¥0')
    expect(formatMoney('-0.005', 'EUR', 3)).toBe('-€0.005')
    expect(formatMoney('12.3', 'XYZ')).toBe('XYZ 12.30')
    expect(formatMoney('oops', 'ILS')).toBe('oops ILS')
    expect(groupDigits('1234567')).toBe('1,234,567')
    expect(absDecimal('-5.20')).toBe('5.2')
  })
})

describe('text safety', () => {
  test('linkifies only http/https', () => {
    const segs = tokenizeLinks('See https://example.com/a?b=1, and http://x.test/(ok). Also javascript:alert(1) and data:text/html,x')
    expect(segs.filter((s) => s.type === 'link').map((s) => s.href)).toEqual([
      'https://example.com/a?b=1',
      'http://x.test/(ok)',
    ])
    expect(isSafeHttpUrl('https://ok.test')).toBe(true)
    expect(isSafeHttpUrl('ftp://ok.test')).toBe(false)
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false)
  })

  test('does not double-match trailing punctuation', () => {
    const segs = tokenizeLinks('(see https://example.com/x).')
    expect(segs.map((s) => s.text).join('')).toBe('(see https://example.com/x).')
    const link = segs.find((s) => s.type === 'link')!
    expect(link.href).toBe('https://example.com/x')
  })

  test('keeps HTML as text', () => {
    const raw = '<script>alert("x")</script> & <b>x</b>'
    const segs = tokenizeLinks(raw)
    expect(segs).toEqual([{ type: 'text', text: raw }])
  })

  test('highlights case-insensitively and handles unicode', () => {
    expect(highlightSegments('Hello hello HELLO', 'hello')).toEqual([
      { text: 'Hello', match: true },
      { text: ' ', match: false },
      { text: 'hello', match: true },
      { text: ' ', match: false },
      { text: 'HELLO', match: true },
    ])
    expect(highlightSegments('חניה גדולה', 'חניה')).toEqual([
      { text: 'חניה', match: true },
      { text: ' גדולה', match: false },
    ])
    expect(highlightSegments('abc', '')).toEqual([{ text: 'abc', match: false }])
  })

  test('snippets and previews', () => {
    expect(snippetAround('aaa bbb ccc', 'bbb', 10)).toBe('aaa bbb ccc')
    expect(snippetAround('aaa bbb ccc', 'bbb', 2)).toBe('…a bbb c…')
    expect(snippetAround('x'.repeat(100), 'zzz', 10).endsWith('…')).toBe(true)
    expect(singleLine('a\n\nb\tc')).toBe('a b c')
    expect(previewForMessage({ kind: 'image', text: '', file_name: 'a.png' })).toBe('📷 a.png')
    expect(previewForMessage({ kind: 'audio', text: '' })).toBe('🎤 Voice message')
    expect(previewForMessage({ kind: 'revoke', text: '' })).toBe('Message deleted')
    expect(previewForMessage({ kind: 'other', text: '' })).toBe('Unsupported message')
    expect(previewForMessage({ kind: 'text', text: 'hi\nthere' })).toBe('hi there')
  })
})

describe('format', () => {
  const now = Math.floor(new Date(2026, 11, 28, 15, 0, 0).getTime() / 1000)
  const at = (d: number, h = 12) => Math.floor(new Date(2026, 11, d, h, 0, 0).getTime() / 1000)

  test('recency buckets', () => {
    expect(recencyBucket(at(28, 9), now)).toBe('Today')
    expect(recencyBucket(at(27), now)).toBe('Yesterday')
    expect(recencyBucket(at(24), now)).toBe('Previous 7 days')
    expect(recencyBucket(at(10), now)).toBe('Previous 30 days')
    expect(recencyBucket(at(1), now)).toBe('Previous 30 days')
    expect(recencyBucket(Math.floor(new Date(2026, 8, 1, 12).getTime() / 1000), now)).toBe('Older')
  })

  test('day labels', () => {
    expect(formatDayLabel(at(28, 9), now)).toBe('Today')
    expect(formatDayLabel(at(27), now)).toBe('Yesterday')
    expect(formatDayLabel(at(22), now)).toBe('Tuesday')
    expect(formatDayLabel(at(10), now)).toContain('Dec 10')
    const lastYear = Math.floor(new Date(2025, 11, 20, 12).getTime() / 1000)
    expect(formatDayLabel(lastYear, now)).toBe('Dec 20, 2025')
  })

  test('misc formatting', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
    expect(initials('Daniel Levi')).toBe('DL')
    expect(initials('נהוראי כהן')).toBe('נכ')
    expect(initials('')).toBe('?')
    expect(truncate('hello world', 6)).toBe('hello…')
    expect(monthLabel('2026-12')).toBe('December 2026')
    expect(monthLabel('bad')).toBe('bad')
    const thisYear = new Date().getFullYear()
    expect(formatDateString(`${thisYear}-12-27`)).toBe('Dec 27')
    expect(formatDateString(`${thisYear - 1}-01-05`)).toBe(`Jan 5, ${thisYear - 1}`)
    expect(formatRelative(now - 30, now)).toBe('just now')
    expect(formatRelative(now - 300, now)).toBe('5m ago')
    expect(formatRelative(at(27), now)).toBe('yesterday')
    expect(hueFor('abc')).toBe(hueFor('abc'))
  })
})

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

describe('message folding', () => {
  test('folds reactions, edits and revokes into targets, keeps orphans', () => {
    const base = msg({ id: 'm1', timestamp_s: 100, text: 'hello' })
    const base2 = msg({ id: 'm2', timestamp_s: 200, text: 'second', target_id: 'm1' })
    const r1 = msg({ id: 'r1', timestamp_s: 150, kind: 'reaction', text: '👍', target_id: 'm1' })
    const r2 = msg({ id: 'r2', timestamp_s: 151, kind: 'reaction', text: '👍', target_id: 'm1', sender_id: 's2' })
    const e1 = msg({ id: 'e1', timestamp_s: 160, kind: 'edit', text: 'hello (edit 1)', target_id: 'm1' })
    const e2 = msg({ id: 'e2', timestamp_s: 170, kind: 'edit', text: 'hello (edit 2)', target_id: 'm1' })
    const v = msg({ id: 'v1', timestamp_s: 180, kind: 'revoke', target_id: 'm2' })
    const orphan = msg({ id: 'r3', timestamp_s: 300, kind: 'reaction', text: '🔥', target_id: 'missing' })

    const res = foldMessages([orphan, v, e2, r2, base2, e1, r1, base])
    expect(res.items.map((i) => i.message.id)).toEqual(['m1', 'm2', 'r3'])
    const m1 = res.items[0]!
    expect(m1.type).toBe('message')
    if (m1.type !== 'message') throw new Error('type')
    expect(m1.reactions).toHaveLength(1)
    expect(m1.reactions[0]!.emoji).toBe('👍')
    expect(m1.reactions[0]!.entries.map((x) => x.id)).toEqual(['r1', 'r2'])
    expect(m1.edits.map((x) => x.id)).toEqual(['e1', 'e2'])
    expect(displayText(m1)).toBe('hello (edit 2)')

    const m2 = res.items[1]!
    if (m2.type !== 'message') throw new Error('type')
    expect(m2.revoke?.id).toBe('v1')
    expect(m2.reply?.id).toBe('m1')
    expect(m2.replyTargetId).toBe('m1')

    const o = res.items[2]!
    expect(o.type).toBe('orphan')
    expect(res.foldedIds.has('r1')).toBe(true)
    expect(res.foldedIds.has('r3')).toBe(false)
    expect(res.byId.has('e2')).toBe(true)
  })

  test('groups by day', () => {
    const d1 = new Date(2026, 11, 27, 10).getTime() / 1000
    const d2 = new Date(2026, 11, 28, 10).getTime() / 1000
    const fold = foldMessages([msg({ id: 'a', timestamp_s: d1 }), msg({ id: 'b', timestamp_s: d2 })])
    const groups = groupItemsByDay(fold.items, d2)
    expect(groups).toHaveLength(2)
    expect(groups[0]!.key).toBe('2026-12-27')
    expect(groups[0]!.label).toBe('Yesterday')
    expect(groups[1]!.label).toBe('Today')
  })

  test('merges pages and advances cursors', () => {
    const a = msg({ id: 'a', timestamp_s: 30 })
    const b = msg({ id: 'b', timestamp_s: 20 })
    const c = msg({ id: 'c', timestamp_s: 10 })
    const merged = mergeMessages([b, a], [c, b])
    expect(merged.map((m) => m.id)).toEqual(['a', 'b', 'c'])
    const t = threadFromInitialPage({ messages: [a, b], next: 'nb', prev: null })
    expect(t.exhaustedOlder).toBe(false)
    expect(t.exhaustedNewer).toBe(true)
    const older = applyOlderPage(t, { messages: [c], next: null, prev: 'pc' })
    expect(older.messages.map((m) => m.id)).toEqual(['a', 'b', 'c'])
    expect(older.exhaustedOlder).toBe(true)
    expect(older.next).toBeNull()
    // loading older must not move the newer boundary
    expect(older.prev).toBeNull()
    expect(older.exhaustedNewer).toBe(true)
    const newer = applyNewerPage(older, { messages: [msg({ id: 'z', timestamp_s: 40 })], next: null, prev: null })
    expect(newer.messages[0]!.id).toBe('z')
    expect(newer.exhaustedNewer).toBe(true)
    expect(newer.next).toBeNull()
    // loading newer must not move the older boundary
    const mid = threadFromInitialPage({ messages: [b], next: 'older-x', prev: 'newer-x' })
    const mOlder = applyOlderPage(mid, { messages: [c], next: null, prev: 'p1' })
    expect(mOlder.prev).toBe('newer-x')
    const mNewer = applyNewerPage(mid, { messages: [a], next: 'n1', prev: null })
    expect(mNewer.next).toBe('older-x')
    const around = applyAroundPage(older, { messages: [msg({ id: 'x', timestamp_s: 5 })], next: 'nx', prev: 'px' })
    expect(around.next).toBe('nx')
    expect(around.prev).toBe('px')
    expect(sortNewestFirst([a, c, b]).map((m) => m.id)).toEqual(['a', 'b', 'c'])
  })
})

function txn(partial: Partial<Txn> & { key: string }): Txn {
  return {
    account_id: 'a1',
    institution: 'Hapoalim',
    date: '2026-12-20',
    processed_date: '2026-12-21',
    original_amount: '-10.00',
    original_currency: 'ILS',
    amount: '-10.00',
    currency: 'ILS',
    description: 'Shop',
    memo: '',
    status: 'completed',
    kind: 'normal',
    installment: null,
    identifier: '',
    category: 'Groceries',
    ...partial,
  }
}

describe('transactions', () => {
  const rows: Txn[] = [
    txn({ key: 'k1', date: '2026-12-20', description: 'Supermarket', category: 'Groceries', amount: '-10.00' }),
    txn({ key: 'k2', date: '2026-11-15', description: 'Coffee', category: 'Dining', status: 'pending', amount: '-5.50', currency: 'ILS' }),
    txn({ key: 'k3', date: '2026-11-02', description: 'Refund', category: '', kind: 'installments', installment: { number: 1, total: 3 }, amount: '30.00', currency: 'ILS' }),
    txn({ key: 'k4', date: '2026-10-01', description: 'AWS', category: 'Bills', amount: '-20.00', original_amount: '-5.00', original_currency: 'USD', currency: 'ILS', identifier: 'INV-9' }),
  ]

  test('filters by query, multi-select, dates, uncategorized', () => {
    expect(filterTransactions(rows, EMPTY_FILTERS)).toHaveLength(4)
    expect(filterTransactions(rows, { ...EMPTY_FILTERS, q: 'inV-9' }).map((t) => t.key)).toEqual(['k4'])
    expect(filterTransactions(rows, { ...EMPTY_FILTERS, category: [UNCATEGORIZED] }).map((t) => t.key)).toEqual(['k3'])
    expect(filterTransactions(rows, { ...EMPTY_FILTERS, status: ['pending'], kind: ['normal'] }).map((t) => t.key)).toEqual(['k2'])
    expect(filterTransactions(rows, { ...EMPTY_FILTERS, from: '2026-11-01', to: '2026-11-30' }).map((t) => t.key)).toEqual(['k2', 'k3'])
    expect(filterTransactions(rows, { ...EMPTY_FILTERS, currency: ['ILS'], category: ['Groceries', 'Bills'] }).map((t) => t.key)).toEqual(['k1', 'k4'])
    expect(categoryToken('')).toBe(UNCATEGORIZED)
    expect(categoryLabel(UNCATEGORIZED)).toBe('Uncategorized')
  })

  test('groups by month, account, category, none and totals exactly', () => {
    const byMonth = groupTransactions(rows, 'month', [])
    expect(byMonth.map((g) => g.key)).toEqual(['2026-12', '2026-11', '2026-10'])
    expect(byMonth[1]!.totals).toEqual([{ currency: 'ILS', amount: '24.5' }])
    expect(byMonth[1]!.count).toBe(2)
    const byCat = groupTransactions(rows, 'category', [])
    expect(byCat.map((g) => g.key)).toEqual(['Bills', 'Dining', 'Groceries', UNCATEGORIZED])
    const none = groupTransactions(rows, 'none', [])
    expect(none).toHaveLength(1)
    expect(none[0]!.rows).toHaveLength(4)
    const accts = groupTransactions(rows, 'account', [{ id: 'a1', institution: 'Hapoalim', currency: 'ILS', balance: null }])
    expect(accts[0]!.label).toBe('Hapoalim · a1')
  })

  test('facets and filter chips', () => {
    const f = transactionFacets(rows)
    expect(f.categories).toEqual(['Bills', 'Dining', 'Groceries', UNCATEGORIZED])
    expect(f.currencies).toEqual(['ILS'])
    expect(f.institutions).toEqual(['Hapoalim'])
    expect(f.accounts).toHaveLength(1)
    const filters = { ...EMPTY_FILTERS, q: 'aws', category: ['Bills'], status: ['pending'], from: '2026-01-01' }
    expect(hasActiveFilters(filters)).toBe(true)
    expect(activeFilterCount(filters)).toBe(4)
    const chips = describeFilters(filters)
    expect(chips.map((c) => `${c.label}:${c.value}`)).toEqual(['Search:aws', 'Category:Bills', 'Status:pending', 'From:2026-01-01'])
    const removed = chips[1]!.remove(filters)
    expect(removed.category).toEqual([])
    expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false)
  })
})

describe('router', () => {
  test('roundtrips every route', () => {
    const routes = [
      { view: 'root' as const },
      { view: 'mcp-settings' as const },
      { view: 'chats' as const, source: 'whatsapp' },
      { view: 'chat' as const, source: 'whatsapp', chatId: '120363001@g.us', messageId: 'm1', filter: { q: 'hi', kind: 'image', sender: 's1' }, jump: 't1' },
      { view: 'contacts' as const, source: 'whatsapp', contactId: '97250@s.whatsapp.net', q: 'dan' },
      { view: 'media' as const, source: 'whatsapp' },
      { view: 'search' as const, source: 'whatsapp', q: 'חניה' },
      { view: 'accounts' as const, source: 'bank', accountId: 'hapoalim:1' },
      {
        view: 'transactions' as const,
        source: 'bank',
        key: 'bank:1:2',
        filters: { ...EMPTY_FILTERS, q: 'aws', account: ['a1', 'a2'], category: ['Bills', UNCATEGORIZED], from: '2026-01-01', to: '2026-02-01', status: ['pending'] },
        group: 'category' as const,
      },
    ]
    for (const r of routes) {
      const url = routeToUrl(r)
      const [path, search] = url.split('?')
      expect(parseRoute(path!, search ? '?' + search : '')).toEqual(r)
    }
  })

  test('defaults and fallbacks', () => {
    expect(parseRoute('/nope', '')).toEqual({ view: 'root' })
    const t = parseRoute('/s/bank/transactions', '?group=weird')
    expect(t.view).toBe('transactions')
    if (t.view === 'transactions') expect(t.group).toBe('month')
    expect(defaultUrlForSource({ name: 'a', kind: 'chat' })).toBe('/s/a/chats')
    expect(defaultUrlForSource({ name: 'b c', kind: 'ledger' })).toBe('/s/b%20c/transactions')
    expect(parseRoute('/s/whatsapp/search', '?q=%D7%97').view).toBe('search')
    expect(parseRoute('/settings/mcp', '')).toEqual({ view: 'mcp-settings' })
    expect(parseRoute('/settings', '')).toEqual({ view: 'mcp-settings' })
    expect(parseRoute('/settings/other', '')).toEqual({ view: 'root' })
  })
})

describe('hex', () => {
  test('base64 roundtrip and dump', () => {
    const bytes = new Uint8Array([0, 1, 65, 66, 127, 255, 10])
    const b64 = bytesToBase64(bytes)
    expect(bytesToHex(bytes)).toBe('000141427fff0a')
    expect(Array.from(base64ToBytes(b64))).toEqual(Array.from(bytes))
    const lines = hexDumpLines(bytes, 4)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toEqual({ offset: '00000000', hex: '00 01 41 42', ascii: '..AB' })
    expect(lines[1]!.hex).toBe('7f ff 0a')
    expect(lines[1]!.ascii).toBe('...')
    expect(hexDumpText(new Uint8Array([]))).toBe('')
    expect(Array.from(base64ToBytes(''))).toEqual([])
  })
})

describe('virtual list math', () => {
  const groups = [
    { key: 'a', rows: Array.from({ length: 10 }, (_, i) => ({ id: `a${i}` })) },
    { key: 'b', rows: Array.from({ length: 5 }, (_, i) => ({ id: `b${i}` })) },
  ]
  test('layout groups with headers', () => {
    const { layouts, totalHeight } = layoutGroups(groups, 40, 30)
    expect(layouts[0]).toMatchObject({ top: 0, height: 430, bodyTop: 30, rowsHeight: 400 })
    expect(layouts[1]).toMatchObject({ top: 430, height: 230, bodyTop: 460 })
    expect(totalHeight).toBe(660)
    const noHeaders = layoutGroups(groups, 40, 30, () => false)
    expect(noHeaders.totalHeight).toBe(600)
  })

  test('visible window and row tops', () => {
    const { layouts } = layoutGroups(groups, 40, 30)
    const win = visibleWindow(groups, layouts, 400, 200, 40, 0)
    expect(win.map((w) => w.layout.key)).toEqual(['a', 'b'])
    expect(win[0]!.rows.map((r) => r.row.id)).toContain('a9')
    expect(win[1]!.rows.map((r) => r.row.id)).toEqual(['b0', 'b1', 'b2', 'b3'])
    expect(computeRowTop(groups, (r) => r.id, 'b2', 40, 30)).toBe(460 + 80)
    expect(computeRowTop(groups, (r) => r.id, 'zz', 40, 30)).toBeNull()
  })

  test('ensure scroll brings offscreen rows into view', () => {
    expect(ensureScrollForRow(0, 500, 100, 40, 30)).toBeNull()
    expect(ensureScrollForRow(0, 500, 1000, 40, 30)).toBe(1000 + 40 - 500 + 32)
    expect(ensureScrollForRow(600, 500, 100, 40, 30)).toBe(38)
    expect(reachedEnd(700, 500, 1300)).toBe(true)
    expect(reachedEnd(0, 500, 1300)).toBe(false)
    expect(reachedEnd(0, 500, 3000)).toBe(false)
  })
})

describe('shortcuts reference', () => {
  test('every section has entries and keys render', () => {
    expect(SHORTCUT_SECTIONS.length).toBeGreaterThan(3)
    const all = SHORTCUT_SECTIONS.flatMap((s) => s.entries)
    expect(all.some((e) => e.keys === 'mod+k')).toBe(true)
    expect(all.some((e) => e.keys === 'g then c')).toBe(true)
    expect(all.some((e) => e.keys === 'o then c')).toBe(true)
    expect(plainKeys('mod+k')).toEqual(['⌘K'])
    expect(plainKeys('g then c')).toEqual(['G', 'C'])
    expect(plainKeys('mod+shift+,')).toEqual(['⌘⇧,'])
  })
})

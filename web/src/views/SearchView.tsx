import { Menu, MenuContent, MenuContextTrigger, MenuItem, MenuItemIcon, MenuSeparator } from '@ui-sdk/react/menu'
import { useShortcut } from '@ui-sdk/react/shortcuts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { Avatar } from '../components/Avatar'
import { EmptyState } from '../components/Empty'
import { Linkified } from '../components/Linkified'
import { VirtualGroupList, type VGroup } from '../components/VirtualGroupList'
import { Icon, kindIcon } from '../icons'
import { fetchMessages } from '../lib/api'
import { formatRelative, formatDateString, kindLabel } from '../lib/format'
import { formatMoney } from '../lib/decimal'
import { setOpenFocused } from '../lib/chords'
import { useFocusEffect, type FocusState } from '../lib/focus'
import { navigate, routeToUrl, useLocation, type Route } from '../lib/router'
import { ensureSource, useStoreSelector } from '../lib/store'
import { useIsPhone } from '../lib/hooks'
import { highlightSegments, previewForMessage, snippetAround } from '../lib/text'
import { categoryLabel } from '../lib/transactions'
import { setFilterOpener } from '../lib/viewControls'
import type { Chat, Contact, Message, Txn } from '../lib/types'

type Result =
  | { key: string; kind: 'message'; message: Message }
  | { key: string; kind: 'chat'; chat: Chat }
  | { key: string; kind: 'contact'; contact: Contact }
  | { key: string; kind: 'txn'; txn: Txn }

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>
  return (
    <>
      {highlightSegments(text, query).map((seg, i) =>
        seg.match ? (
          <mark key={i} className="hl">
            {seg.text}
          </mark>
        ) : (
          <span key={i}>{seg.text}</span>
        )
      )}
    </>
  )
}

const RECENT_KEY = 'itsmine.recentSearches'

function loadRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY)
    const arr = raw ? JSON.parse(raw) : []
    return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string').slice(0, 8) : []
  } catch {
    return []
  }
}

function saveRecent(q: string) {
  const clean = q.trim()
  if (!clean) return
  try {
    const prev = loadRecent().filter((x) => x.toLowerCase() !== clean.toLowerCase())
    localStorage.setItem(RECENT_KEY, JSON.stringify([clean, ...prev].slice(0, 8)))
  } catch {
    /* ignore */
  }
}

export function SearchView({ route }: { route: Extract<Route, { view: 'search' }> }) {
  const { source } = route
  const app = useApp()
  const loc = useLocation()
  const dataChats = useStoreSelector((s) => s.data[source]?.chats ?? null)
  const dataContacts = useStoreSelector((s) => s.data[source]?.contacts ?? null)
  const dataTxns = useStoreSelector((s) => s.data[source]?.transactions ?? null)
  const sourceKind = useStoreSelector((s) => s.sources.find((x) => x.name === source)?.kind ?? 'chat')
  const revision = useStoreSelector((s) => s.data[source]?.revision ?? null)

  const [text, setText] = useState(route.q)
  const [debounced, setDebounced] = useState(route.q)
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [recent, setRecent] = useState<string[]>(() => loadRecent())
  const inputRef = useRef<HTMLInputElement | null>(null)
  const reqRef = useRef(0)

  useEffect(() => {
    ensureSource(source)
  }, [source])

  // Sync the field when the URL changes from outside (back/forward, recent click).
  useEffect(() => {
    setText(route.q)
    setDebounced(route.q)
  }, [route.q])

  useEffect(() => {
    inputRef.current?.focus()
  }, [loc.key])

  useEffect(() => {
    const onFocus = () => inputRef.current?.focus()
    window.addEventListener('itsmine:focus-search', onFocus)
    return () => window.removeEventListener('itsmine:focus-search', onFocus)
  }, [])

  useEffect(() => {
    setFilterOpener(() => inputRef.current?.focus())
    return () => setFilterOpener(null)
  }, [source])

  // Debounce typing into the URL.
  useEffect(() => {
    if (text === route.q) return
    const t = setTimeout(() => {
      navigate(routeToUrl({ ...route, q: text }), { replace: true })
    }, 180)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text])

  useEffect(() => {
    const t = setTimeout(() => setDebounced(text), 240)
    return () => clearTimeout(t)
  }, [text])

  useEffect(() => {
    if (debounced.trim()) {
      const t = setTimeout(() => {
        saveRecent(debounced)
        setRecent(loadRecent())
      }, 500)
      return () => clearTimeout(t)
    }
  }, [debounced])

  const q = debounced.trim()

  // Remote message search (chat sources only).
  useEffect(() => {
    if (sourceKind !== 'chat') return
    const my = ++reqRef.current
    setError(null)
    if (!q) {
      setMessages(null)
      setNext(null)
      return
    }
    const t = setTimeout(() => {
      fetchMessages({ source, q, limit: 100 })
        .then((r) => {
          if (my !== reqRef.current) return
          setMessages(r.messages)
          setNext(r.next)
        })
        .catch((e: Error) => {
          if (my !== reqRef.current) return
          setError(e.message || 'Search failed')
          setMessages([])
        })
    }, 60)
    return () => clearTimeout(t)
  }, [source, q, sourceKind, revision])

  const loadMore = useCallback(() => {
    if (!next || loadingMore || sourceKind !== 'chat') return
    setLoadingMore(true)
    const my = reqRef.current
    fetchMessages({ source, q, before: next, limit: 100 })
      .then((r) => {
        if (my !== reqRef.current) return
        setMessages((prev) => {
          const map = new Map<string, Message>()
          for (const m of prev ?? []) map.set(`${m.chat_id}:${m.id}`, m)
          for (const m of r.messages) map.set(`${m.chat_id}:${m.id}`, m)
          return [...map.values()].sort((a, b) => b.timestamp_s - a.timestamp_s || a.id.localeCompare(b.id))
        })
        setNext(r.next)
        setLoadingMore(false)
      })
      .catch((e: Error) => {
        setError(e.message || 'Search failed')
        setLoadingMore(false)
      })
  }, [next, loadingMore, source, q, sourceKind])

  // Local matches.
  const localChats = useMemo(() => {
    if (!q || !dataChats) return []
    const n = q.toLowerCase()
    return dataChats
      .filter((c) => `${c.name}\n${c.id}`.toLowerCase().includes(n))
      .slice(0, 40)
  }, [q, dataChats])

  const localContacts = useMemo(() => {
    if (!q || !dataContacts) return []
    const n = q.toLowerCase()
    return dataContacts
      .filter((c) => `${c.name}\n${c.push_name}\n${c.id}`.toLowerCase().includes(n))
      .slice(0, 40)
  }, [q, dataContacts])

  const localTxns = useMemo(() => {
    if (!q || !dataTxns) return []
    const n = q.toLowerCase()
    return dataTxns
      .filter((t) =>
        `${t.description}\n${t.memo}\n${t.category}\n${t.identifier}\n${t.institution}\n${t.account_id}\n${t.amount}\n${t.currency}\n${t.date}`
          .toLowerCase()
          .includes(n)
      )
      .slice(0, 120)
  }, [q, dataTxns])

  const results = useMemo(() => {
    const messageResults: Result[] = (messages ?? [])
      .filter((m) => m.chat_id && m.id)
      .map((m) => ({ key: `msg:${m.chat_id}:${m.id}`, kind: 'message', message: m }))
    const chatResults: Result[] = localChats.map((c) => ({ key: `chat:${c.id}`, kind: 'chat', chat: c }))
    const contactResults: Result[] = localContacts.map((c) => ({ key: `contact:${c.id}`, kind: 'contact', contact: c }))
    const txnResults: Result[] = localTxns.map((t) => ({ key: `txn:${t.key}`, kind: 'txn', txn: t }))

    const groups: VGroup<Result>[] = []
    if (messageResults.length)
      groups.push({
        key: 'messages',
        label: (
          <span className="vgroup-label">
            <span>Messages</span>
            <span className="vgroup-count">{messageResults.length}</span>
          </span>
        ),
        rows: messageResults,
      })
    if (chatResults.length)
      groups.push({
        key: 'chats',
        label: (
          <span className="vgroup-label">
            <span>Chats</span>
            <span className="vgroup-count">{chatResults.length}</span>
          </span>
        ),
        rows: chatResults,
      })
    if (contactResults.length)
      groups.push({
        key: 'contacts',
        label: (
          <span className="vgroup-label">
            <span>Contacts</span>
            <span className="vgroup-count">{contactResults.length}</span>
          </span>
        ),
        rows: contactResults,
      })
    if (txnResults.length)
      groups.push({
        key: 'transactions',
        label: (
          <span className="vgroup-label">
            <span>Transactions</span>
            <span className="vgroup-count">{txnResults.length}</span>
          </span>
        ),
        rows: txnResults,
      })
    return groups
  }, [messages, localChats, localContacts, localTxns])

  const flat = useMemo(() => results.flatMap((g) => g.rows), [results])
  const isPhone = useIsPhone()
  const rowH = isPhone ? (app.display.density === 'compact' ? 52 : 64) : app.display.density === 'compact' ? 38 : 48
  const headerH = isPhone ? 32 : 30

  const openResult = useCallback(
    (r: Result) => {
      if (r.kind === 'message') {
        navigate(
          routeToUrl({
            view: 'chat',
            source,
            chatId: r.message.chat_id,
            messageId: r.message.id,
            filter: { q: '', kind: '', sender: '' },
            jump: null,
          }),
          { openedFrom: loc.key }
        )
      } else if (r.kind === 'chat') {
        navigate(`/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(r.chat.id)}`)
      } else if (r.kind === 'contact') {
        navigate(`/s/${encodeURIComponent(source)}/contacts/${encodeURIComponent(r.contact.id)}`, { openedFrom: loc.key })
      } else {
        navigate(`/s/${encodeURIComponent(source)}/transactions/${encodeURIComponent(r.txn.key)}`, { openedFrom: loc.key })
      }
    },
    [source, loc.key]
  )

  const move = useCallback(
    (delta: number) => {
      if (!flat.length) return
      const idx = cursor ? flat.findIndex((r) => r.key === cursor) : -1
      let nextIdx = idx + delta
      if (idx < 0) nextIdx = delta > 0 ? 0 : flat.length - 1
      nextIdx = Math.max(0, Math.min(flat.length - 1, nextIdx))
      const r = flat[nextIdx]!
      setCursor(r.key)
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(r.key)}"]`)?.scrollIntoView({ block: 'nearest' })
      })
    },
    [flat, cursor]
  )

  useShortcut('j', () => move(1), { description: 'Next result' })
  useShortcut('k', () => move(-1), { description: 'Previous result' })
  useShortcut('down', () => move(1), { description: 'Next result' })
  useShortcut('up', () => move(-1), { description: 'Previous result' })
  const openFocused = useCallback(() => {
    const r = flat.find((x) => x.key === cursor)
    if (r) openResult(r)
    else inputRef.current?.focus()
  }, [flat, cursor, openResult])
  useShortcut('enter', openFocused, { description: 'Open result' })
  useEffect(() => {
    setOpenFocused(openFocused)
    return () => setOpenFocused(null)
  }, [openFocused])
  useShortcut('space', () => {
    const r = flat.find((x) => x.key === cursor)
    if (!r) return
    if (r.kind === 'message')
      app.setPeek({ type: 'message', source, message: r.message, key: r.key, chatName: r.message.chat_name })
    else if (r.kind === 'chat') app.setPeek({ type: 'chat', source, chat: r.chat, key: r.key })
    else if (r.kind === 'contact') app.setPeek({ type: 'contact', source, contact: r.contact, key: r.key })
    else app.setPeek({ type: 'txn', source, txn: r.txn, key: r.key })
  }, { description: 'Peek result' })
  useShortcut(
    'escape',
    () => {
      if (text) {
        setText('')
        navigate(routeToUrl({ ...route, q: '' }), { replace: true })
        inputRef.current?.focus()
      } else if (cursor) {
        setCursor(null)
      } else {
        navigate(sourceKind === 'chat' ? `/s/${encodeURIComponent(source)}/chats` : `/s/${encodeURIComponent(source)}/transactions`)
      }
    },
    { description: 'Clear search', allowInInput: true }
  )

  const cursorResult = cursor ? flat.find((r) => r.key === cursor) ?? null : null
  const focusState: FocusState = useMemo(() => {
    if (!cursorResult) return { item: null, link: null, selectedCount: 0, selectedKeys: [], source }
    if (cursorResult.kind === 'message') {
      const m = cursorResult.message
      return {
        item: {
          kind: 'message',
          source,
          chatId: m.chat_id,
          chatName: m.chat_name,
          id: m.id,
          text: m.text,
          msgKind: m.kind,
          targetId: m.target_id,
          hasMedia: Boolean(m.media),
          fileName: m.media?.file_name,
        },
        link: `/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(m.chat_id)}?m=${encodeURIComponent(m.id)}`,
        selectedCount: 0,
        selectedKeys: [],
        source,
      }
    }
    if (cursorResult.kind === 'chat')
      return {
        item: { kind: 'chat', source, id: cursorResult.chat.id, name: cursorResult.chat.name || cursorResult.chat.id },
        link: `/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(cursorResult.chat.id)}`,
        selectedCount: 0,
        selectedKeys: [],
        source,
      }
    if (cursorResult.kind === 'contact')
      return {
        item: {
          kind: 'contact',
          source,
          id: cursorResult.contact.id,
          name: cursorResult.contact.name || cursorResult.contact.push_name || cursorResult.contact.id,
        },
        link: `/s/${encodeURIComponent(source)}/contacts/${encodeURIComponent(cursorResult.contact.id)}`,
        selectedCount: 0,
        selectedKeys: [],
        source,
      }
    const t = cursorResult.txn
    return {
      item: {
        kind: 'txn',
        source,
        key: t.key,
        description: t.description,
        accountId: t.account_id,
        institution: t.institution,
        category: t.category,
        status: t.status,
        txnKind: t.kind,
        date: t.date,
      },
      link: `/s/${encodeURIComponent(source)}/transactions/${encodeURIComponent(t.key)}`,
      selectedCount: 0,
      selectedKeys: [],
      source,
    }
  }, [cursorResult, source])
  useFocusEffect(focusState, [focusState])

  const searching = text.trim().length > 0 && text.trim() !== debounced
  const showEmpty = q && !searching && flat.length === 0 && messages !== null

  return (
    <div className="view view-search">
      <div className="search-bar">
        <Icon name="search" size={16} />
        <input
          ref={inputRef}
          className="search-input"
          type="text"
          placeholder={sourceKind === 'chat' ? 'Search messages, chats, contacts…' : 'Search transactions and accounts…'}
          aria-label="Search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              move(1)
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              move(-1)
            } else if (e.key === 'Enter' && cursor) {
              const r = flat.find((x) => x.key === cursor)
              if (r) {
                e.preventDefault()
                openResult(r)
              }
            } else if (e.key === 'Escape' && !text) {
              e.preventDefault()
              ;(e.target as HTMLInputElement).blur()
            }
          }}
          onFocus={() => undefined}
          autoFocus
        />
        {text && (
          <button className="icon-btn" aria-label="Clear search" onClick={() => setText('')}>
            <Icon name="x" size={14} />
          </button>
        )}
        <span className="kbd">/</span>
      </div>

      {!text.trim() ? (
        <div className="search-idle">
          {recent.length > 0 && (
            <div className="recent-searches">
              <div className="side-heading">Recent searches</div>
              <div className="recent-list">
                {recent.map((r) => (
                  <button key={r} className="recent-chip" onClick={() => setText(r)}>
                    <Icon name="clock" size={12} /> {r}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="search-tips">
            <div className="side-heading">Search tips</div>
            <ul>
              <li>Search reads message text across every chat in this source.</li>
              <li>Chats and contacts are matched locally, so they appear instantly.</li>
              <li className="search-tips-keys">
                Press <span className="kbd">j</span>/<span className="kbd">k</span> to move, <span className="kbd">Enter</span> to open,{' '}
                <span className="kbd">Space</span> to peek.
              </li>
            </ul>
          </div>
        </div>
      ) : showEmpty ? (
        <EmptyState icon="search" title={`No results for “${q}”`}>
          Try a shorter word, or search a different source.
        </EmptyState>
      ) : (
        <VirtualGroupList<Result>
          groups={results}
          rowHeight={rowH}
          headerHeight={headerH}
          rowKey={(r) => r.key}
          ariaLabel="Search results"
          onReachEnd={loadMore}
          empty={searching ? <div className="empty-state delayed-fade"><div className="empty-title">Searching…</div></div> : null}
          renderRow={(r) => {
            if (r.kind === 'message') {
              const m = r.message
              const author = m.from_me ? 'You' : m.sender_name || m.sender_id || 'Unknown sender'
              return (
                <Menu
                  onAction={(action) => {
                    if (action === 'open') openResult(r)
                    else if (action === 'peek') app.setPeek({ type: 'message', source, message: m, key: r.key, chatName: m.chat_name })
                    else if (action === 'copy-id') app.copyId(m.id, 'Message ID')
                    else if (action === 'copy-link')
                      app.copyLink(
                        `/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(m.chat_id)}?m=${encodeURIComponent(m.id)}`,
                        'Message link'
                      )
                    else if (action === 'copy-text') app.copyText(m.text, 'Message text')
                  }}
                >
                  <MenuContextTrigger
                tabIndex={-1}
                    className={`row search-row${cursor === r.key ? ' cursor' : ''}`}
                    data-row-key={r.key}
                    onClick={() => {
                      setCursor(r.key)
                      openResult(r)
                    }}
                  >
                    <Avatar name={author} id={m.sender_id || m.id} size={24} />
                    <div className="search-row-main">
                      <div className="search-row-top">
                        <span className="search-row-title" dir="auto">
                          <Highlight text={m.chat_name || m.chat_id} query={q} />
                        </span>
                        <span className="muted small" dir="auto">
                          {author}
                        </span>
                        <span className="search-row-time">{formatRelative(m.timestamp_s, app.now)}</span>
                      </div>
                      <div className="search-row-snippet">
                        {m.kind !== 'text' && <Icon name={kindIcon(m.kind)} size={12} className="preview-kind-icon" />}
                        <Linkified
                          text={
                            m.text
                              ? app.display.density === 'compact'
                                ? snippetAround(m.text, q, 44)
                                : snippetAround(m.text, q, 80)
                              : previewForMessage({ kind: m.kind, text: '', file_name: m.media?.file_name }) || kindLabel(m.kind)
                          }
                          query={q}
                          preserveNewlines={false}
                        />
                      </div>
                    </div>
                  </MenuContextTrigger>
                  <MenuContent className="menu">
                    <MenuItem value="open" shortcut="enter">
                      <MenuItemIcon>
                        <Icon name="messageSquare" size={14} />
                      </MenuItemIcon>
                      Open in chat
                    </MenuItem>
                    <MenuItem value="peek" shortcut="space">
                      <MenuItemIcon>
                        <Icon name="eye" size={14} />
                      </MenuItemIcon>
                      Peek
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem value="copy-id" shortcut="mod+.">
                      <MenuItemIcon>
                        <Icon name="copy" size={14} />
                      </MenuItemIcon>
                      Copy message ID
                    </MenuItem>
                    <MenuItem value="copy-link" shortcut="mod+shift+,">
                      <MenuItemIcon>
                        <Icon name="link" size={14} />
                      </MenuItemIcon>
                      Copy link to message
                    </MenuItem>
                    <MenuItem value="copy-text">
                      <MenuItemIcon>
                        <Icon name="copy" size={14} />
                      </MenuItemIcon>
                      Copy message text
                    </MenuItem>
                  </MenuContent>
                </Menu>
              )
            }
            if (r.kind === 'chat') {
              const c = r.chat
              return (
                <div
                  className={`row search-row${cursor === r.key ? ' cursor' : ''}`}
                  data-row-key={r.key}
                  onClick={() => {
                    setCursor(r.key)
                    openResult(r)
                  }}
                >
                  <Avatar name={c.name || c.id} id={c.id} size={24} group={c.is_group} />
                  <div className="search-row-main">
                    <div className="search-row-top">
                      <span className="search-row-title" dir="auto">
                        <Highlight text={c.name || c.id} query={q} />
                      </span>
                      <span className="badge badge-soft">chat</span>
                      <span className="search-row-time">{c.message_count} messages</span>
                    </div>
                    <div className="search-row-snippet mono">{c.id}</div>
                  </div>
                </div>
              )
            }
            if (r.kind === 'contact') {
              const c = r.contact
              return (
                <div
                  className={`row search-row${cursor === r.key ? ' cursor' : ''}`}
                  data-row-key={r.key}
                  onClick={() => {
                    setCursor(r.key)
                    openResult(r)
                  }}
                >
                  <Avatar name={c.name || c.push_name || c.id} id={c.id} size={24} />
                  <div className="search-row-main">
                    <div className="search-row-top">
                      <span className="search-row-title" dir="auto">
                        <Highlight text={c.name || c.push_name || 'Unknown contact'} query={q} />
                      </span>
                      {c.push_name && (
                        <span className="muted small" dir="auto">
                          <Highlight text={c.push_name} query={q} />
                        </span>
                      )}
                      <span className="badge badge-soft">contact</span>
                    </div>
                    <div className="search-row-snippet mono">{c.id}</div>
                  </div>
                </div>
              )
            }
            const t = r.txn
            const neg = t.amount.startsWith('-')
            return (
              <div
                className={`row search-row txn-search-row${cursor === r.key ? ' cursor' : ''}`}
                data-row-key={r.key}
                onClick={() => {
                  setCursor(r.key)
                  openResult(r)
                }}
              >
                <div className="search-row-main">
                  <div className="search-row-top">
                    <span className="search-row-title" dir="auto">
                      <Highlight text={t.description || '(no description)'} query={q} />
                    </span>
                    {t.category && <span className="badge badge-soft">{categoryLabel(t.category)}</span>}
                    {t.status === 'pending' && <span className="badge badge-warn">pending</span>}
                    <span className="search-row-time">{formatDateString(t.date)}</span>
                  </div>
                  <div className="search-row-snippet">
                    {t.institution} · <span className="mono">{t.account_id}</span>
                    {t.memo ? ` · ${t.memo}` : ''}
                  </div>
                </div>
                <span className={`txn-amount${neg ? ' neg' : ' pos'}`}>{formatMoney(t.amount, t.currency)}</span>
              </div>
            )
          }}
        />
      )}
      {error && <div className="error-text small search-error">{error}</div>}
    </div>
  )
}

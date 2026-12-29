import { Menu, MenuContent, MenuContextTrigger, MenuItem, MenuItemIcon, MenuSeparator } from '@ui-sdk/react/menu'
import { Popover, PopoverContent, PopoverTitle } from '@ui-sdk/react/popover'
import { Input } from '@ui-sdk/react/input'
import { Resizable, ResizableHandle, ResizablePanel } from '@ui-sdk/react/resizable'
import { useShortcut } from '@ui-sdk/react/shortcuts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { Avatar } from '../components/Avatar'
import { EmptyState } from '../components/Empty'
import { Kbd } from '../components/Kbd'
import { Linkified } from '../components/Linkified'
import { VirtualGroupList, type VGroup } from '../components/VirtualGroupList'
import { Icon, kindIcon } from '../icons'
import { fetchMessages } from '../lib/api'
import { setOpenFocused } from '../lib/chords'
import { useFocusEffect, type FocusState } from '../lib/focus'
import { formatDate, formatTime, kindLabel } from '../lib/format'
import { blurActiveIfNotInput, useIsPhone } from '../lib/hooks'
import { closeDetail, getViewState, navigate, routeToUrl, saveViewState, useLocation, type Route } from '../lib/router'
import { ensureSource, useStoreSelector } from '../lib/store'
import { previewForMessage } from '../lib/text'
import { computeRowTop, ensureScrollForRow } from '../lib/virtual'
import { getFilterAnchor, setFilterOpener } from '../lib/viewControls'
import type { Contact, Message } from '../lib/types'

type Saved = { cursor: string | null; scrollTop: number; selected: string[] }

function contactName(c: Contact): string {
  return c.name || c.push_name || c.id
}

function letterOf(c: Contact): string {
  const n = contactName(c).trim()
  const ch = Array.from(n)[0] ?? '#'
  const up = ch.toUpperCase()
  return /[A-Z]/.test(up) ? up : /[\u0590-\u05FF]/.test(ch) ? 'עברית' : '#'
}

function ContactDetail({
  source,
  contact,
  onOpenMessage,
  onClose,
}: {
  source: string
  contact: Contact
  onOpenMessage: (m: Message) => void
  onClose: () => void
}) {
  const app = useApp()
  const isPhone = useIsPhone()
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reqId = useRef(0)

  useEffect(() => {
    const my = ++reqId.current
    setMessages(null)
    setNext(null)
    setError(null)
    setLoading(true)
    fetchMessages({ source, sender_id: contact.id, limit: 100 })
      .then((r) => {
        if (my !== reqId.current) return
        setMessages(r.messages)
        setNext(r.next)
        setLoading(false)
      })
      .catch((e: Error) => {
        if (my !== reqId.current) return
        setError(e.message || 'Failed to load messages')
        setLoading(false)
      })
  }, [source, contact.id])

  const loadMore = useCallback(() => {
    if (!next || loading) return
    setLoading(true)
    fetchMessages({ source, sender_id: contact.id, before: next, limit: 100 })
      .then((r) => {
        setMessages((prev) => {
          const map = new Map<string, Message>()
          for (const m of prev ?? []) map.set(m.id, m)
          for (const m of r.messages) map.set(m.id, m)
          return [...map.values()].sort((a, b) => b.timestamp_s - a.timestamp_s || b.id.localeCompare(a.id))
        })
        setNext(r.next)
        setLoading(false)
      })
      .catch((e: Error) => {
        setError(e.message || 'Failed to load more')
        setLoading(false)
      })
  }, [source, contact.id, next, loading])

  const link = `/s/${encodeURIComponent(source)}/contacts/${encodeURIComponent(contact.id)}`

  return (
    <div className="detail-panel">
      <div className="detail-head">
        <div className="detail-title-row">
          <button className="icon-btn mobile-back" aria-label="Back to contacts" onClick={onClose}>
            <Icon name="chevronLeft" size={18} />
          </button>
          <span className="detail-title" dir="auto">
            {isPhone ? contactName(contact) : 'Contact'}
          </span>
        </div>
        <div className="detail-head-actions">
          <button className="icon-btn detail-close" aria-label="Close contact" onClick={onClose} title="Back to contacts (Esc)">
            <Icon name="x" size={14} />
          </button>
        </div>
      </div>
      <div className="detail-body">
        <div className="chat-info-head">
          <Avatar name={contactName(contact)} id={contact.id} size={36} />
          <div className="chat-info-title">
            <strong dir="auto">{contact.name || contact.push_name || 'Unknown contact'}</strong>
            <span dir="auto">{contact.push_name || 'No push name'}</span>
          </div>
        </div>
        <dl className="props">
          <dt>Contact ID</dt>
          <dd className="mono">{contact.id}</dd>
          <dt>Book name</dt>
          <dd dir="auto">{contact.name || <span className="muted">—</span>}</dd>
          <dt>Push name</dt>
          <dd dir="auto">{contact.push_name || <span className="muted">—</span>}</dd>
        </dl>
        <div className="detail-media-actions">
          <button className="btn btn-xs" onClick={() => app.copyId(contact.id, 'Contact ID')}>
            <Icon name="copy" size={12} /> Copy ID
          </button>
          <button className="btn btn-xs" onClick={() => app.copyLink(link, 'Contact link')}>
            <Icon name="link" size={12} /> Copy link
          </button>
        </div>

        <section className="detail-section">
          <h4>Messages from this contact</h4>
          {error && <div className="error-text small">{error}</div>}
          {!messages && !error && <div className="muted small delayed-fade">Loading messages…</div>}
          {messages && messages.length === 0 && <div className="muted small">No archived messages from this contact.</div>}
          {messages && messages.length > 0 && (
            <div className="related-list contact-messages">
              {messages.map((m) => (
                <button key={`${m.chat_id}:${m.id}`} className="related-row contact-msg-row" onClick={() => onOpenMessage(m)}>
                  <span className="contact-msg-kind">
                    <Icon name={kindIcon(m.kind)} size={13} />
                  </span>
                  <span className="related-main">
                    <span className="contact-msg-chat" dir="auto">
                      {m.chat_name || m.chat_id}
                    </span>
                    <span className="contact-msg-text" dir="auto">
                      <Linkified
                        text={
                          m.text
                            ? m.text.slice(0, 140)
                            : previewForMessage({ kind: m.kind, text: '', file_name: m.media?.file_name }) || kindLabel(m.kind)
                        }
                        preserveNewlines={false}
                      />
                    </span>
                    <span className="muted small">
                      {formatDate(m.timestamp_s)} {formatTime(m.timestamp_s)} · {kindLabel(m.kind)}
                    </span>
                  </span>
                  <Icon name="chevronRight" size={12} />
                </button>
              ))}
              {next && (
                <button className="btn btn-xs contact-more" onClick={loadMore} disabled={loading}>
                  {loading ? 'Loading…' : 'Load older messages'}
                </button>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

export function ContactsView({ route }: { route: Extract<Route, { view: 'contacts' }> }) {
  const { source } = route
  const app = useApp()
  const loc = useLocation()
  const contacts = useStoreSelector((s) => s.data[source]?.contacts ?? null)
  const error = useStoreSelector((s) => s.data[source]?.error ?? null)
  const isPhone = useIsPhone()
  const rowH = isPhone ? (app.display.density === 'compact' ? 50 : 58) : app.display.density === 'compact' ? 34 : 40
  const headerH = isPhone ? 32 : 28

  useEffect(() => {
    ensureSource(source)
  }, [source])

  const saved = useMemo(() => getViewState<Saved>(loc.key), [loc.key])
  const [cursor, setCursor] = useState<string | null>(saved?.cursor ?? route.contactId)
  const [selected, setSelected] = useState<Set<string>>(() => new Set(saved?.selected ?? []))
  const [anchor, setAnchor] = useState<string | null>(route.contactId ?? saved?.cursor ?? null)
  const [filterOpen, setFilterOpen] = useState(false)
  const listEl = useRef<HTMLDivElement | null>(null)
  const pendingScroll = useRef<number | null>(saved?.scrollTop ?? null)

  const q = route.q
  const filtered = useMemo(() => {
    if (!contacts) return null
    const needle = q.trim().toLowerCase()
    const list = needle
      ? contacts.filter((c) =>
          `${c.name}\n${c.push_name}\n${c.id}`.toLowerCase().includes(needle)
        )
      : contacts
    return [...list].sort((a, b) => contactName(a).localeCompare(contactName(b), undefined, { sensitivity: 'base' }))
  }, [contacts, q])

  const groups: VGroup<Contact>[] = useMemo(() => {
    if (!filtered) return []
    const map = new Map<string, Contact[]>()
    for (const c of filtered) {
      const l = letterOf(c)
      const arr = map.get(l)
      if (arr) arr.push(c)
      else map.set(l, [c])
    }
    const keys = [...map.keys()].sort((a, b) => (a === '#' ? 1 : b === '#' ? -1 : a === 'עברית' ? 1 : b === 'עברית' ? -1 : a.localeCompare(b)))
    return keys.map((k) => ({
      key: k,
      label: (
        <span className="vgroup-label">
          <span>{k}</span>
          <span className="vgroup-count">{map.get(k)!.length}</span>
        </span>
      ),
      rows: map.get(k)!,
    }))
  }, [filtered])

  const flatIds = useMemo(() => groups.flatMap((g) => g.rows.map((c) => c.id)), [groups])

  useEffect(() => {
    const s = getViewState<Saved>(loc.key)
    if (s) {
      setCursor(s.cursor)
      setSelected(new Set(s.selected))
      setAnchor(s.cursor)
      pendingScroll.current = s.scrollTop
      if (listEl.current) {
        listEl.current.scrollTop = s.scrollTop
        pendingScroll.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.key])

  useEffect(() => {
    const id = route.contactId
    if (id) setCursor(id)
  }, [route.contactId])

  const save = useCallback(
    (patch: Partial<Saved>) => {
      saveViewState(loc.key, {
        cursor,
        selected: [...selected],
        scrollTop: listEl.current?.scrollTop ?? 0,
        ...patch,
      })
    },
    [loc.key, cursor, selected]
  )
  useEffect(() => {
    save({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, selected])

  const setQuery = useCallback(
    (value: string) => {
      navigate(routeToUrl({ ...route, q: value }), { replace: true })
    },
    [route]
  )

  useEffect(() => {
    setFilterOpener(() => setFilterOpen(true))
    return () => setFilterOpener(null)
  }, [])

  const baseListUrl = `/s/${encodeURIComponent(source)}/contacts`

  const openContact = useCallback(
    (id: string) => {
      saveViewState(loc.key, { cursor: id, selected: [...selected], scrollTop: listEl.current?.scrollTop ?? 0 } satisfies Saved)
      const url = `/s/${encodeURIComponent(source)}/contacts/${encodeURIComponent(id)}`
      if (route.contactId || loc.openedFrom) navigate(url, { replace: true })
      else navigate(url, { openedFrom: loc.key })
    },
    [source, route.contactId, loc.key, loc.openedFrom, selected]
  )

  const closeContact = useCallback(() => {
    closeDetail(baseListUrl)
  }, [baseListUrl])

  const scrollToContact = useCallback(
    (id: string) => {
      const el = listEl.current
      if (!el) return
      const top = computeRowTop(
        groups.map((g) => ({ key: g.key, rows: g.rows })),
        (r) => r.id,
        id,
        rowH,
        headerH,
        (k) => groups.find((g) => g.key === k)?.label != null
      )
      if (top == null) return
      const target = ensureScrollForRow(el.scrollTop, el.clientHeight, top, rowH, headerH)
      if (target != null) el.scrollTop = target
      requestAnimationFrame(() => {
        el.querySelector<HTMLElement>(`[data-row-key="contact:${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' })
      })
    },
    [groups, rowH]
  )

  const moveCursor = useCallback(
    (delta: number, openAfter = false) => {
      blurActiveIfNotInput()
      if (!flatIds.length) return
      const idx = cursor ? flatIds.indexOf(cursor) : -1
      let next = idx + delta
      if (idx < 0) next = delta > 0 ? 0 : flatIds.length - 1
      next = Math.max(0, Math.min(flatIds.length - 1, next))
      const id = flatIds[next]!
      setCursor(id)
      setAnchor(id)
      scrollToContact(id)
      if (openAfter || route.contactId) openContact(id)
    },
    [flatIds, cursor, scrollToContact, openContact, route.contactId]
  )

  useShortcut('j', () => moveCursor(1), { description: 'Next contact' })
  useShortcut('k', () => moveCursor(-1), { description: 'Previous contact' })
  useShortcut('down', () => moveCursor(1), { description: 'Next contact' })
  useShortcut('up', () => moveCursor(-1), { description: 'Previous contact' })
  useShortcut('shift+j', () => moveCursor(1, true), { description: 'Open next contact' })
  useShortcut('shift+k', () => moveCursor(-1, true), { description: 'Open previous contact' })
  const openFocused = useCallback(() => {
    if (cursor) openContact(cursor)
  }, [cursor, openContact])
  useShortcut('enter', openFocused, { description: 'Open contact' })
  useEffect(() => {
    setOpenFocused(openFocused)
    return () => setOpenFocused(null)
  }, [openFocused])
  useShortcut('x', () => {
    if (!cursor) return
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(cursor)) next.delete(cursor)
      else next.add(cursor)
      return next
    })
  }, { description: 'Select contact' })
  useShortcut('mod+a', () => setSelected(new Set(flatIds)), { description: 'Select all contacts' })
  useShortcut('f', () => setFilterOpen(true), { description: 'Filter contacts' })
  useShortcut('shift+f', () => setQuery(''), { description: 'Clear all filters' })
  useShortcut('space', () => {
    if (!cursor || !filtered) return
    const c = filtered.find((x) => x.id === cursor)
    if (c) app.setPeek({ type: 'contact', source, contact: c, key: `contact:${c.id}` })
  }, { description: 'Peek contact' })
  useShortcut(
    'escape',
    () => {
      if (route.contactId) closeContact()
      else if (filterOpen) setFilterOpen(false)
      else if (selected.size) setSelected(new Set())
      else if (cursor) setCursor(null)
    },
    { description: 'Close contact / back', allowInInput: false }
  )

  const cursorContact = cursor && filtered ? filtered.find((c) => c.id === cursor) ?? null : null
  const openContactObj = route.contactId && contacts ? contacts.find((c) => c.id === route.contactId) ?? null : null
  const focusTarget = openContactObj ?? cursorContact
  const focusState: FocusState = useMemo(
    () => ({
      item: focusTarget ? { kind: 'contact', source, id: focusTarget.id, name: contactName(focusTarget) } : null,
      link: focusTarget ? `/s/${encodeURIComponent(source)}/contacts/${encodeURIComponent(focusTarget.id)}` : null,
      selectedCount: selected.size,
      selectedKeys: [...selected],
      source,
    }),
    [focusTarget, selected, source]
  )
  useFocusEffect(focusState, [focusState])

  const onViewport = useCallback(
    (el: HTMLDivElement) => {
      listEl.current = el
      const top = pendingScroll.current ?? getViewState<Saved>(loc.key)?.scrollTop ?? null
      if (top != null) {
        el.scrollTop = top
        pendingScroll.current = null
      }
    },
    [loc.key]
  )

  if (!contacts) {
    return (
      <div className="view view-list">
        <EmptyState icon="users" title={error ? 'Could not load contacts' : 'Loading contacts'} delayed={!error}>
          {error ?? 'Reading the address book…'}
        </EmptyState>
      </div>
    )
  }

  const filterPopover = (
    <Popover open={filterOpen} onOpenChange={(next) => setFilterOpen(next)}>
      <PopoverContent anchor={getFilterAnchor()} side="bottom" align="end" sideOffset={6} className="filter-pop" initialFocus="auto">
        <div className="filter-panel">
          <PopoverTitle className="filter-title">Filter contacts</PopoverTitle>
          <div className="filter-field">
            <label className="filter-label" htmlFor="contact-filter-q">
              Name, push name or ID
            </label>
            <Input
              id="contact-filter-q"
              type="text"
              placeholder="Search contacts…"
              value={q}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className="filter-actions">
            <button className="btn btn-xs" onClick={() => setQuery('')} disabled={!q}>
              Clear filters
            </button>
            <span className="muted small">{q ? 'Filters apply live' : ''}</span>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )

  const list = (
    <div className="list-pane">
      <div className="list-toolbar">
        <span className="list-toolbar-title">
          Contacts <span className="count">{filtered?.length ?? 0}</span>
          {q ? <span className="list-toolbar-query">· “{q}”</span> : null}
        </span>
      </div>
      <VirtualGroupList<Contact>
        groups={groups}
        rowHeight={rowH}
        headerHeight={headerH}
        rowKey={(c) => `contact:${c.id}`}
        ariaLabel="Contacts"
        onViewport={onViewport}
        onScroll={() => save({})}
        empty={<EmptyState icon="users" title={q ? 'No contacts match' : 'No contacts yet'} />}
        renderRow={(c) => {
          const name = contactName(c)
          return (
            <Menu
              onAction={(action) => {
                if (action === 'open') openContact(c.id)
                else if (action === 'peek') app.setPeek({ type: 'contact', source, contact: c, key: `contact:${c.id}` })
                else if (action === 'copy-id') app.copyId(c.id, 'Contact ID')
                else if (action === 'copy-link')
                  app.copyLink(`/s/${encodeURIComponent(source)}/contacts/${encodeURIComponent(c.id)}`, 'Contact link')
              }}
            >
              <MenuContextTrigger
                tabIndex={-1}
                className={`row contact-row${cursor === c.id ? ' cursor' : ''}${selected.has(c.id) ? ' selected' : ''}${route.contactId === c.id ? ' opened' : ''}`}
                data-row-key={`contact:${c.id}`}
                onClick={(e: React.MouseEvent) => {
                  if (e.shiftKey) {
                    const a = anchor ?? c.id
                    const ia = flatIds.indexOf(a)
                    const ib = flatIds.indexOf(c.id)
                    setSelected((prev) => {
                      const next = new Set(prev)
                      if (ia >= 0 && ib >= 0) {
                        const [lo, hi] = ia < ib ? [ia, ib] : [ib, ia]
                        for (let i = lo; i <= hi; i++) next.add(flatIds[i]!)
                      } else next.add(c.id)
                      return next
                    })
                    setCursor(c.id)
                    return
                  }
                  if (e.metaKey || e.ctrlKey) {
                    setSelected((prev) => {
                      const next = new Set(prev)
                      if (next.has(c.id)) next.delete(c.id)
                      else next.add(c.id)
                      return next
                    })
                    setCursor(c.id)
                    return
                  }
                  setCursor(c.id)
                  setAnchor(c.id)
                  openContact(c.id)
                }}
              >
                {selected.has(c.id) && (
                  <span className="row-check">
                    <Icon name="check" size={12} />
                  </span>
                )}
                <Avatar
                  name={name}
                  id={c.id}
                  size={isPhone ? (app.display.density === 'compact' ? 24 : 28) : app.display.density === 'compact' ? 18 : 22}
                />
                <div className="contact-row-main">
                  <span className="contact-row-name" dir="auto">
                    {c.name || c.push_name || <span className="muted">Unknown contact</span>}
                  </span>
                  {c.name && c.push_name && app.display.density !== 'compact' && (
                    <span className="contact-row-sub" dir="auto">
                      {c.push_name}
                    </span>
                  )}
                </div>
                <span className="contact-row-id mono">{c.id}</span>
              </MenuContextTrigger>
              <MenuContent className="menu">
                <MenuItem value="open" shortcut="enter">
                  <MenuItemIcon>
                    <Icon name="user" size={14} />
                  </MenuItemIcon>
                  Open contact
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
                  Copy contact ID
                </MenuItem>
                <MenuItem value="copy-link" shortcut="mod+shift+,">
                  <MenuItemIcon>
                    <Icon name="link" size={14} />
                  </MenuItemIcon>
                  Copy link to contact
                </MenuItem>
              </MenuContent>
            </Menu>
          )
        }}
      />
      <div className="list-footer-hint">
        <Kbd keys="j" />
        <Kbd keys="k" />
        <span>navigate</span>
        <Kbd keys="enter" />
        <span>open</span>
        <Kbd keys="shift+j" />
        <span>next</span>
        <Kbd keys="x" />
        <span>select</span>
        <Kbd keys="f" />
        <span>filter</span>
      </div>
    </div>
  )

  const detail = openContactObj ? (
    <ContactDetail
      source={source}
      contact={openContactObj}
      onClose={closeContact}
      onOpenMessage={(m) => {
        navigate(
          routeToUrl({
            view: 'chat',
            source,
            chatId: m.chat_id,
            messageId: m.id,
            filter: { q: '', kind: '', sender: '' },
            jump: null,
          })
        )
      }}
    />
  ) : route.contactId ? (
    <div className="detail-panel">
      <EmptyState icon="user" title="Contact not found">
        <span className="mono small">{route.contactId}</span>
      </EmptyState>
    </div>
  ) : null

  if (isPhone) {
    return (
      <div className="view view-contacts">
        {filterPopover}
        <div className="list-split-mobile">{detail ?? list}</div>
      </div>
    )
  }

  return (
    <div className="view view-contacts">
      {filterPopover}
      {detail ? (
        <Resizable key="split" className="list-split" autoSaveId="itsmine-contacts-split" defaultLayout={[45, 55]}>
          <ResizablePanel id="contacts-list" defaultSize={45} minSize="230px">
            {list}
          </ResizablePanel>
          <ResizableHandle aria-label="Resize contact detail" className="resize-handle" />
          <ResizablePanel id="contacts-detail" defaultSize={55} minSize="240px">
            {detail}
          </ResizablePanel>
        </Resizable>
      ) : (
        <Resizable key="single" className="list-split" autoSaveId="itsmine-contacts-split">
          <ResizablePanel id="contacts-list">{list}</ResizablePanel>
        </Resizable>
      )}
    </div>
  )
}

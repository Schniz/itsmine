import { Menu, MenuContent, MenuContextTrigger, MenuItem, MenuItemIcon, MenuSeparator } from '@ui-sdk/react/menu'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShortcut } from '@ui-sdk/react/shortcuts'
import { useApp } from '../context'
import { Avatar } from '../components/Avatar'
import { EmptyState } from '../components/Empty'
import { Kbd } from '../components/Kbd'
import { VirtualGroupList, type VGroup } from '../components/VirtualGroupList'
import { Icon, kindIcon } from '../icons'
import { formatRelative, recencyBucket, RECENCY_ORDER } from '../lib/format'
import { prefetchChat, useStoreSelector } from '../lib/store'
import { useFocusEffect, type FocusState } from '../lib/focus'
import { setOpenFocused } from '../lib/chords'
import { blurActiveIfNotInput, useIsPhone } from '../lib/hooks'
import { getViewState, navigate, saveViewState, useLocation, type Route } from '../lib/router'
import { computeRowTop, ensureScrollForRow } from '../lib/virtual'
import { previewForMessage } from '../lib/text'
import type { Chat } from '../lib/types'

type Saved = { cursor: string | null; scrollTop: number; selected: string[] }

export function ChatsView({ route }: { route: Extract<Route, { view: 'chats' }> }) {
  const source = route.source
  const app = useApp()
  const loc = useLocation()
  const chatsRaw = useStoreSelector((s) => s.data[source]?.chats ?? null)
  const error = useStoreSelector((s) => s.data[source]?.error ?? null)
  const chats = useMemo(() => {
    if (!chatsRaw) return null
    return [...chatsRaw].sort((a, b) => b.last_message_s - a.last_message_s)
  }, [chatsRaw])

  const isPhone = useIsPhone()
  const rowH = isPhone ? (app.display.density === 'compact' ? 52 : 64) : app.display.density === 'compact' ? 36 : 44
  const headerH = isPhone ? 32 : 30

  const saved = useMemo(() => getViewState<Saved>(loc.key), [loc.key])
  const [cursor, setCursor] = useState<string | null>(saved?.cursor ?? null)
  const [selected, setSelected] = useState<Set<string>>(() => new Set(saved?.selected ?? []))
  const [anchor, setAnchor] = useState<string | null>(saved?.cursor ?? null)
  const listEl = useRef<HTMLDivElement | null>(null)
  const pendingScroll = useRef<number | null>(saved?.scrollTop ?? null)

  const groups: VGroup<Chat>[] = useMemo(() => {
    if (!chats) return []
    if (app.display.chatGroup === 'none') {
      return [{ key: 'all', label: undefined, rows: chats }]
    }
    const map = new Map<string, Chat[]>()
    for (const c of chats) {
      const bucket = recencyBucket(c.last_message_s, app.now)
      const arr = map.get(bucket)
      if (arr) arr.push(c)
      else map.set(bucket, [c])
    }
    return RECENCY_ORDER.filter((b) => map.has(b)).map((b) => ({
      key: b,
      label: (
        <span className="vgroup-label">
          <span>{b}</span>
          <span className="vgroup-count">{map.get(b)!.length}</span>
        </span>
      ),
      rows: map.get(b)!,
    }))
  }, [chats, app.display.chatGroup, app.now])

  const flatIds = useMemo(() => groups.flatMap((g) => g.rows.map((c) => c.id)), [groups])

  // Restore on back/forward (including scroll).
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
      // Scroll into view
      const grpRows = groups
      const top = computeRowTop(
        grpRows.map((g) => ({ key: g.key, rows: g.rows })),
        (row) => row.id,
        id,
        rowH,
        headerH,
        (k) => grpRows.find((g) => g.key === k)?.label != null
      )
      const el = listEl.current
      if (el && top != null) {
        const vh = el.clientHeight
        const target = ensureScrollForRow(el.scrollTop, vh, top, rowH, headerH)
        const grp = grpRows.find((g) => g.rows.some((r) => r.id === id))
        if (target != null) {
          el.scrollTop = target
        }
        if (grp) {
          // If the row is virtualized away, bring it into view first.
          requestAnimationFrame(() => {
            const rowEl = el.querySelector<HTMLElement>(`[data-row-key="chat:${CSS.escape(id)}"]`)
            if (rowEl) rowEl.scrollIntoView({ block: 'nearest' })
          })
        }
      }
      prefetchChat(source, id)
      if (openAfter) {
        navigate(`/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(id)}`, { openedFrom: null })
      }
    },
    [flatIds, cursor, groups, rowH, source]
  )

  const openChat = useCallback(
    (id: string, opts: { push?: boolean } = {}) => {
      saveViewState(loc.key, {
        cursor: id,
        selected: [...selected],
        scrollTop: listEl.current?.scrollTop ?? 0,
      } satisfies Saved)
      const url = `/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(id)}`
      if (opts.push === false) navigate(url, { replace: true })
      else navigate(url, { openedFrom: loc.key })
    },
    [source, loc.key, selected]
  )

  const toggleSelected = useCallback(
    (id: string, mode: 'toggle' | 'range' | 'only') => {
      setCursor(id)
      setAnchor((a) => a ?? id)
      setSelected((prev) => {
        const next = new Set(prev)
        if (mode === 'only') {
          next.add(id)
        } else if (mode === 'toggle') {
          if (next.has(id)) next.delete(id)
          else next.add(id)
        } else if (mode === 'range') {
          const a = anchor ?? id
          const ia = flatIds.indexOf(a)
          const ib = flatIds.indexOf(id)
          if (ia >= 0 && ib >= 0) {
            const [lo, hi] = ia < ib ? [ia, ib] : [ib, ia]
            for (let i = lo; i <= hi; i++) next.add(flatIds[i]!)
          } else next.add(id)
        }
        return next
      })
    },
    [anchor, flatIds]
  )

  useShortcut('j', () => moveCursor(1), { description: 'Next chat' })
  useShortcut('k', () => moveCursor(-1), { description: 'Previous chat' })
  useShortcut('down', () => moveCursor(1), { description: 'Next chat' })
  useShortcut('up', () => moveCursor(-1), { description: 'Previous chat' })
  useShortcut('shift+j', () => moveCursor(1, true), { description: 'Open next chat' })
  useShortcut('shift+k', () => moveCursor(-1, true), { description: 'Open previous chat' })
  const openFocused = useCallback(() => {
    if (cursor) openChat(cursor)
  }, [cursor, openChat])
  useShortcut('enter', openFocused, { description: 'Open chat' })
  useEffect(() => {
    setOpenFocused(openFocused)
    return () => setOpenFocused(null)
  }, [openFocused])
  useShortcut('x', () => {
    if (cursor) toggleSelected(cursor, 'toggle')
  }, { description: 'Select chat' })
  useShortcut('mod+a', () => setSelected(new Set(flatIds)), { description: 'Select all chats' })
  useShortcut('escape', () => {
    if (selected.size) setSelected(new Set())
    else if (cursor) setCursor(null)
  }, { description: 'Clear selection', allowInInput: true })
  useShortcut('space', () => {
    if (!cursor || !chats) return
    const c = chats.find((x) => x.id === cursor)
    if (c) app.setPeek({ type: 'chat', source, chat: c, key: `chat:${c.id}` })
  }, { description: 'Peek chat' })

  const cursorChat = cursor && chats ? chats.find((c) => c.id === cursor) : null
  const focusState: FocusState = useMemo(
    () => ({
      item: cursorChat ? { kind: 'chat', source, id: cursorChat.id, name: cursorChat.name || cursorChat.id } : null,
      link: cursorChat ? `/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(cursorChat.id)}` : null,
      selectedCount: selected.size,
      selectedKeys: [...selected].map((id) => id),
      source,
    }),
    [cursorChat, selected, source]
  )
  useFocusEffect(focusState, [focusState])

  if (!chats) {
    return (
      <div className="view view-list">
        <EmptyState icon="messageSquare" title={error ? 'Could not load chats' : 'Loading chats'} delayed={!error}>
          {error ? error : 'Reading the archive…'}
        </EmptyState>
      </div>
    )
  }

  return (
    <div className="view view-list">
      <VirtualGroupList<Chat>
        groups={groups}
        rowHeight={rowH}
        headerHeight={headerH}
        rowKey={(c) => `chat:${c.id}`}
        onViewport={onViewport}
        onScroll={() => save({})}
        ariaLabel="All chats"
        empty={<EmptyState icon="messageSquare" title="No chats yet" />}
        renderRow={(c) => {
          const name = c.name || c.id
          const isFav = app.isFavorite(source, 'chat', c.id)
          const previewText = c.preview ? previewForMessage({ kind: c.preview.kind, text: c.preview.text }) : ''
          const senderPrefix = c.preview ? (c.preview.from_me ? 'You: ' : c.preview.sender_name ? c.preview.sender_name + ': ' : '') : ''
          return (
            <Menu
              onAction={(action) => {
                if (action === 'open') openChat(c.id)
                else if (action === 'peek') app.setPeek({ type: 'chat', source, chat: c, key: `chat:${c.id}` })
                else if (action === 'copy-id') app.copyId(c.id, 'Chat ID')
                else if (action === 'copy-link')
                  app.copyLink(`/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(c.id)}`, 'Chat link')
                else if (action === 'fav') app.toggleFavorite(source, 'chat', c.id)
              }}
            >
              <MenuContextTrigger
                tabIndex={-1}
                className={`row chat-row${cursor === c.id ? ' cursor' : ''}${selected.has(c.id) ? ' selected' : ''}`}
                data-row-key={`chat:${c.id}`}
                onMouseEnter={() => prefetchChat(source, c.id)}
                onFocus={() => prefetchChat(source, c.id)}
                onClick={(e) => {
                  if (e.shiftKey) {
                    toggleSelected(c.id, 'range')
                    return
                  }
                  if (e.metaKey || e.ctrlKey) {
                    toggleSelected(c.id, 'toggle')
                    return
                  }
                  setCursor(c.id)
                  openChat(c.id)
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
                  size={isPhone ? (app.display.density === 'compact' ? 26 : 32) : app.display.density === 'compact' ? 20 : 24}
                  group={c.is_group}
                />
                <div className="chat-row-main">
                  <div className="chat-row-top">
                    <span className="chat-row-name" dir="auto">
                      {name}
                    </span>
                    {c.is_group && <Icon name="users" size={12} className="row-meta-icon" />}
                    {isFav && <Icon name="star" size={12} className="fav-icon" />}
                    <span className="chat-row-time">{formatRelative(c.last_message_s, app.now)}</span>
                  </div>
                  {app.display.density !== 'compact' && app.display.previews && (
                    <div className="chat-row-preview">
                      {c.preview && c.preview.kind !== 'text' && (
                        <Icon name={kindIcon(c.preview.kind)} size={12} className="preview-kind-icon" />
                      )}
                      <span className="preview-text" dir="auto">
                        {senderPrefix}
                        {previewText || 'No messages'}
                      </span>
                    </div>
                  )}
                </div>
                <span className="chat-row-count" title={`${c.message_count} messages`}>
                  {c.message_count}
                </span>
              </MenuContextTrigger>
              <MenuContent className="menu">
                <MenuItem value="open" shortcut="enter">
                  <MenuItemIcon>
                    <Icon name="messageSquare" size={14} />
                  </MenuItemIcon>
                  Open chat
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
                  Copy chat ID
                </MenuItem>
                <MenuItem value="copy-link" shortcut="mod+shift+,">
                  <MenuItemIcon>
                    <Icon name="link" size={14} />
                  </MenuItemIcon>
                  Copy link to chat
                </MenuItem>
                <MenuSeparator />
                <MenuItem value="fav">
                  <MenuItemIcon>
                    <Icon name="star" size={14} />
                  </MenuItemIcon>
                  {isFav ? 'Remove from favorites' : 'Add to favorites'}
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
        <Kbd keys="space" />
        <span>peek</span>
      </div>
    </div>
  )
}

import { Menu, MenuContent, MenuContextTrigger, MenuItem, MenuItemIcon, MenuSeparator } from '@ui-sdk/react/menu'
import { useShortcut } from '@ui-sdk/react/shortcuts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { EmptyState } from '../components/Empty'
import { Kbd } from '../components/Kbd'
import { Icon, kindIcon } from '../icons'
import { fetchMessages, mediaUrl } from '../lib/api'
import { setOpenFocused } from '../lib/chords'
import { blurActiveIfNotInput } from '../lib/hooks'
import { useFocusEffect, type FocusState } from '../lib/focus'
import { formatBytes, formatDate, formatDateTime, formatTime, kindLabel, monthLabel } from '../lib/format'
import { downloadMedia, isImageMime, isVideoMime } from '../lib/media'
import { navigate, routeToUrl, type Route } from '../lib/router'
import { ensureSource, useStoreSelector } from '../lib/store'
import type { Message } from '../lib/types'

const MEDIA_KINDS = ['image', 'video', 'audio', 'document', 'sticker']
const mediaCache = new Map<string, Promise<Message[]>>()

function loadAllMedia(source: string, revision: string | null): Promise<Message[]> {
  const key = `${source}:${revision ?? ''}`
  const hit = mediaCache.get(key)
  if (hit) return hit
  const p = (async () => {
    const lists = await Promise.all(
      MEDIA_KINDS.map(async (kind) => {
        const out: Message[] = []
        let before: string | null = null
        for (let i = 0; i < 20; i++) {
          const r = await fetchMessages({ source, kind, before, limit: 1000 })
          out.push(...r.messages)
          if (!r.next) break
          before = r.next
        }
        return out
      })
    )
    const map = new Map<string, Message>()
    for (const list of lists) for (const m of list) map.set(`${m.chat_id}:${m.id}`, m)
    return [...map.values()].sort((a, b) => b.timestamp_s - a.timestamp_s || a.id.localeCompare(b.id))
  })()
  mediaCache.set(key, p)
  p.catch(() => mediaCache.delete(key))
  return p
}

type KindFilter = 'all' | 'image' | 'video' | 'sticker' | 'audio' | 'document'

export function MediaView({ route }: { route: Extract<Route, { view: 'media' }> }) {
  const { source } = route
  const app = useApp()
  const revision = useStoreSelector((s) => s.data[source]?.revision ?? null)
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [kindFilter, setKindFilter] = useState<KindFilter>('all')
  const [cursor, setCursor] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    ensureSource(source)
  }, [source])

  useEffect(() => {
    let alive = true
    setError(null)
    loadAllMedia(source, revision)
      .then((list) => {
        if (alive) setMessages(list)
      })
      .catch((e: Error) => {
        if (alive) setError(e.message || 'Failed to load media')
      })
    return () => {
      alive = false
    }
  }, [source, revision])

  const filtered = useMemo(() => {
    if (!messages) return null
    if (kindFilter === 'all') return messages
    if (kindFilter === 'sticker') return messages.filter((m) => m.kind === 'sticker')
    if (kindFilter === 'image') return messages.filter((m) => m.kind === 'image')
    return messages.filter((m) => m.kind === kindFilter)
  }, [messages, kindFilter])

  const groups = useMemo(() => {
    if (!filtered) return []
    const map = new Map<string, Message[]>()
    for (const m of filtered) {
      const d = new Date(m.timestamp_s * 1000)
      const localKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      const arr = map.get(localKey)
      if (arr) arr.push(m)
      else map.set(localKey, [m])
    }
    return [...map.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([key, rows]) => ({ key, label: monthLabel(key), rows }))
  }, [filtered])

  const flat = useMemo(() => groups.flatMap((g) => g.rows), [groups])

  const keyFor = (m: Message) => `media:${m.chat_id}:${m.id}`

  const scrollTo = useCallback((m: Message) => {
    requestAnimationFrame(() => {
      const el = scrollRef.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(keyFor(m))}"]`)
      el?.scrollIntoView({ block: 'nearest' })
    })
  }, [])

  const move = useCallback(
    (delta: number, open = false) => {
      blurActiveIfNotInput()
      if (!flat.length) return
      const idx = cursor ? flat.findIndex((m) => keyFor(m) === cursor) : -1
      let next = idx + delta
      if (idx < 0) next = delta > 0 ? 0 : flat.length - 1
      next = Math.max(0, Math.min(flat.length - 1, next))
      const m = flat[next]!
      setCursor(keyFor(m))
      scrollTo(m)
      if (open) app.openLightbox(source, m)
    },
    [flat, cursor, scrollTo, source, app]
  )

  const openInChat = useCallback(
    (m: Message) => {
      navigate(
        routeToUrl({ view: 'chat', source, chatId: m.chat_id, messageId: m.id, filter: { q: '', kind: '', sender: '' }, jump: null })
      )
    },
    [source]
  )

  useShortcut('j', () => move(1), { description: 'Next media' })
  useShortcut('k', () => move(-1), { description: 'Previous media' })
  useShortcut('down', () => move(1), { description: 'Next media' })
  useShortcut('up', () => move(-1), { description: 'Previous media' })
  const openFocused = useCallback(() => move(0, true), [move])
  useShortcut('enter', openFocused, { description: 'Open media' })
  useEffect(() => {
    setOpenFocused(openFocused)
    return () => setOpenFocused(null)
  }, [openFocused])
  useShortcut('space', () => {
    if (!cursor) return
    const m = flat.find((x) => keyFor(x) === cursor)
    if (m) app.setPeek({ type: 'message', source, message: m, key: keyFor(m), chatName: m.chat_name })
  }, { description: 'Peek media' })
  useShortcut('escape', () => {
    if (cursor) setCursor(null)
  }, { description: 'Clear selection', allowInInput: true })

  const cursorMsg = cursor ? flat.find((m) => keyFor(m) === cursor) ?? null : null
  const focusState: FocusState = useMemo(() => {
    if (!cursorMsg) return { item: null, link: null, selectedCount: 0, selectedKeys: [], source }
    return {
      item: {
        kind: 'message',
        source,
        chatId: cursorMsg.chat_id,
        chatName: cursorMsg.chat_name,
        id: cursorMsg.id,
        text: cursorMsg.text,
        msgKind: cursorMsg.kind,
        targetId: cursorMsg.target_id,
        hasMedia: Boolean(cursorMsg.media),
        fileName: cursorMsg.media?.file_name,
      },
      link: `/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(cursorMsg.chat_id)}?m=${encodeURIComponent(cursorMsg.id)}`,
      selectedCount: 0,
      selectedKeys: [],
      source,
    }
  }, [cursorMsg, source])
  useFocusEffect(focusState, [focusState])

  useEffect(() => {
    if (flash) {
      const t = setTimeout(() => setFlash(null), 1200)
      return () => clearTimeout(t)
    }
  }, [flash])

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: messages?.length ?? 0 }
    for (const k of MEDIA_KINDS) c[k] = 0
    for (const m of messages ?? []) if (m.kind in c) c[m.kind] = (c[m.kind] ?? 0) + 1
    return c
  }, [messages])

  const tabs: { key: KindFilter; label: string; icon: string }[] = [
    { key: 'all', label: 'All', icon: 'layers' },
    { key: 'image', label: 'Photos', icon: 'image' },
    { key: 'video', label: 'Videos', icon: 'video' },
    { key: 'sticker', label: 'Stickers', icon: 'smile' },
    { key: 'audio', label: 'Audio', icon: 'mic' },
    { key: 'document', label: 'Documents', icon: 'fileText' },
  ]

  return (
    <div className="view view-media">
      <div className="list-toolbar media-toolbar">
        <span className="list-toolbar-title">
          Media gallery <span className="count">{filtered?.length ?? 0}</span>
        </span>
        <div className="media-tabs" role="tablist" aria-label="Media type">
          {tabs.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={kindFilter === t.key}
              className={`media-tab${kindFilter === t.key ? ' active' : ''}`}
              onClick={() => setKindFilter(t.key)}
            >
              <Icon name={t.icon as never} size={13} /> {t.label}
              <span className="media-tab-count">{counts[t.key] ?? 0}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="media-scroll" ref={scrollRef}>
        {error ? (
          <EmptyState icon="alert" title="Could not load media">
            {error}
          </EmptyState>
        ) : !filtered ? (
          <EmptyState icon="image" title="Loading media" delayed>
            Collecting media messages…
          </EmptyState>
        ) : filtered.length === 0 ? (
          <EmptyState icon="image" title="No media here yet" />
        ) : (
          groups.map((g) => (
            <section key={g.key} className="media-group">
              <div className="media-group-head">
                <span className="vgroup-label">
                  <span>{g.label}</span>
                  <span className="vgroup-count">{g.rows.length}</span>
                </span>
              </div>
              <div className="media-grid">
                {g.rows.map((m) => {
                  const media = m.media!
                  const url = mediaUrl(source, m.chat_id, m.id)
                  const isCursor = cursor === keyFor(m)
                  const visual = isImageMime(media.mime) || isVideoMime(media.mime)
                  return (
                    <Menu
                      key={`${m.chat_id}:${m.id}`}
                      onAction={(action) => {
                        if (action === 'open') app.openLightbox(source, m)
                        else if (action === 'chat') openInChat(m)
                        else if (action === 'copy-id') app.copyId(m.id, 'Message ID')
                        else if (action === 'copy-link')
                          app.copyLink(
                            `/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(m.chat_id)}?m=${encodeURIComponent(m.id)}`,
                            'Message link'
                          )
                        else if (action === 'download') downloadMedia(source, m.chat_id, m.id, media.file_name)
                        else if (action === 'peek') app.setPeek({ type: 'message', source, message: m, key: keyFor(m), chatName: m.chat_name })
                      }}
                    >
                      <MenuContextTrigger
                tabIndex={-1}
                        className={`media-tile${isCursor ? ' cursor' : ''}${flash === m.id ? ' flash' : ''}${visual ? ' visual' : ' file'}`}
                        data-row-key={keyFor(m)}
                        onClick={() => {
                          setCursor(keyFor(m))
                          app.openLightbox(source, m)
                        }}
                        onMouseEnter={() => setFlash(m.id)}
                      >
                        {isImageMime(media.mime) ? (
                          <img src={url} alt={media.file_name || 'Image'} loading="lazy" />
                        ) : isVideoMime(media.mime) ? (
                          <video src={url} muted preload="metadata" playsInline />
                        ) : (
                          <div className="media-file">
                            <Icon name={kindIcon(m.kind)} size={26} />
                            <span className="media-file-name" dir="auto">
                              {media.file_name || kindLabel(m.kind)}
                            </span>
                            <span className="muted small">{formatBytes(media.size)}</span>
                          </div>
                        )}
                        {isVideoMime(media.mime) && (
                          <span className="media-play">
                            <Icon name="video" size={16} />
                          </span>
                        )}
                        <div className="media-overlay">
                          <span className="media-chat" dir="auto">
                            {m.chat_name || m.chat_id}
                          </span>
                          <span className="media-meta">
                            {formatDate(m.timestamp_s)} {formatTime(m.timestamp_s)} · {formatBytes(media.size)}
                          </span>
                        </div>
                      </MenuContextTrigger>
                      <MenuContent className="menu">
                        <MenuItem value="open" shortcut="enter">
                          <MenuItemIcon>
                            <Icon name="eye" size={14} />
                          </MenuItemIcon>
                          Preview media
                        </MenuItem>
                        <MenuItem value="peek" shortcut="space">
                          <MenuItemIcon>
                            <Icon name="eye" size={14} />
                          </MenuItemIcon>
                          Peek message
                        </MenuItem>
                        <MenuItem value="chat">
                          <MenuItemIcon>
                            <Icon name="messageSquare" size={14} />
                          </MenuItemIcon>
                          Open in chat
                        </MenuItem>
                        <MenuSeparator />
                        <MenuItem value="download">
                          <MenuItemIcon>
                            <Icon name="download" size={14} />
                          </MenuItemIcon>
                          Download
                        </MenuItem>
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
                      </MenuContent>
                    </Menu>
                  )
                })}
              </div>
            </section>
          ))
        )}
      </div>
      <div className="list-footer-hint">
        <Kbd keys="j" />
        <Kbd keys="k" />
        <span>navigate media</span>
        <Kbd keys="enter" />
        <span>preview</span>
        <Kbd keys="space" />
        <span>peek</span>
        <span className="muted">· {formatDateTime(app.now)}</span>
      </div>
    </div>
  )
}

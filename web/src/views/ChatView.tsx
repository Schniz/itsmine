import { Menu, MenuContent, MenuContextTrigger, MenuItem, MenuItemIcon, MenuSeparator, MenuTrigger } from '@ui-sdk/react/menu'
import { Popover, PopoverContent, PopoverTitle } from '@ui-sdk/react/popover'
import { Input } from '@ui-sdk/react/input'
import { Listbox, ListboxItem, ListboxItemIndicator } from '@ui-sdk/react/listbox'
import { Resizable, ResizableHandle, ResizablePanel } from '@ui-sdk/react/resizable'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { useShortcut } from '@ui-sdk/react/shortcuts'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { Avatar } from '../components/Avatar'
import { ChatInfo } from '../components/ChatInfo'
import { EmptyState } from '../components/Empty'
import { Linkified } from '../components/Linkified'
import { MessageDetail } from '../components/MessageDetail'
import { Icon, kindIcon } from '../icons'
import { mediaUrl } from '../lib/api'
import { getMessageDetail, prefetchMessageDetail } from '../lib/detailCache'
import { setOpenFocused } from '../lib/chords'
import { blurActiveIfNotInput, useIsPhone } from '../lib/hooks'
import { useFocusEffect, type FocusState } from '../lib/focus'
import { formatBytes, formatTime, hueFor, kindLabel } from '../lib/format'
import { downloadMedia, isAudioMime, isImageMime, isVideoMime } from '../lib/media'
import {
  displayText,
  foldMessages,
  groupItemsByDay,
  isRevoked,
  type DisplayItem,
} from '../lib/messages'
import {
  closeDetail,
  EMPTY_CHAT_FILTER,
  getViewState,
  navigate,
  routeToUrl,
  saveViewState,
  useLocation,
  type ChatFilter,
  type Route,
} from '../lib/router'
import { ensureThread, getState, hasChatFilter, loadAround, loadNewer, loadOlder, mergeThreadMessages, threadKey, useStoreSelector } from '../lib/store'
import { previewForMessage, singleLine } from '../lib/text'
import { getFilterAnchor, setFilterAnchor, setFilterOpener } from '../lib/viewControls'
import type { Chat, Message } from '../lib/types'

const KINDS = ['text', 'image', 'video', 'audio', 'document', 'sticker', 'reaction', 'edit', 'revoke', 'other']

type Saved = { cursor: string | null; scrollTop: number }

function MediaMissing({ label }: { label: string }) {
  return (
    <span className="media-missing">
      <Icon name="image" size={16} /> {label}
    </span>
  )
}

function MediaBlock({
  source,
  message,
  onOpen,
}: {
  source: string
  message: Message
  onOpen: () => void
}) {
  const [failed, setFailed] = useState(false)
  const media = message.media
  if (!media) return null
  const url = mediaUrl(source, message.chat_id, message.id)
  if (failed) return <MediaMissing label={`${media.file_name || kindLabel(message.kind)} not available`} />
  if (isImageMime(media.mime)) {
    return (
      <button
        className={`msg-media msg-image${message.kind === 'sticker' ? ' msg-sticker' : ''}`}
        onClick={(e) => {
          e.stopPropagation()
          onOpen()
        }}
        aria-label={`Open ${media.file_name || kindLabel(message.kind)}`}
      >
        <img src={url} alt={media.file_name || kindLabel(message.kind)} loading="lazy" onError={() => setFailed(true)} />
      </button>
    )
  }
  if (isVideoMime(media.mime)) {
    return (
      <div className="msg-media msg-video" onClick={(e) => e.stopPropagation()}>
        <video src={url} controls preload="metadata" playsInline onError={() => setFailed(true)} />
      </div>
    )
  }
  if (isAudioMime(media.mime)) {
    return (
      <div className="msg-media msg-audio" onClick={(e) => e.stopPropagation()}>
        <div className="msg-audio-head">
          <Icon name="mic" size={14} />
          <span>{media.file_name || 'Audio'}</span>
          <span className="muted small">{formatBytes(media.size)}</span>
        </div>
        <audio src={url} controls preload="metadata" onError={() => setFailed(true)} />
      </div>
    )
  }
  return (
    <div className="msg-attachment" onClick={(e) => e.stopPropagation()}>
      <span className="msg-attachment-icon">
        <Icon name="fileText" size={18} />
      </span>
      <span className="msg-attachment-main">
        <span className="msg-attachment-name" dir="auto">
          {media.file_name || 'File'}
        </span>
        <span className="muted small">
          {media.mime} · {formatBytes(media.size)}
        </span>
      </span>
      <button
        className="btn btn-xs"
        onClick={() => downloadMedia(source, message.chat_id, message.id, media.file_name)}
        title="Download file"
      >
        <Icon name="download" size={12} /> Download
      </button>
    </div>
  )
}

function ThreadRow({
  source,
  chatId,
  item,
  query,
  isCursor,
  isSelected,
  isFlash,
  onClick,
  onOpenDetail,
  onJumpTarget,
}: {
  source: string
  chatId: string
  item: DisplayItem
  query: string
  isCursor: boolean
  isSelected: boolean
  isFlash: boolean
  onClick: (id: string, e: React.MouseEvent) => void
  onOpenDetail: (id: string) => void
  onJumpTarget: (id: string) => void
}) {
  const app = useApp()
  const m = item.message
  const fromMe = m.from_me
  const author = fromMe ? 'You' : m.sender_name || m.sender_id || 'Unknown sender'
  const hue = hueFor(m.sender_id || m.id)
  const link = `/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(chatId)}?m=${encodeURIComponent(m.id)}`
  const isOrphan = item.type === 'orphan'

  const commonMenu = (
    <>
      <MenuItem value="open" shortcut="enter">
        <MenuItemIcon>
          <Icon name="eye" size={14} />
        </MenuItemIcon>
        Inspect message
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
      {m.text && (
        <MenuItem value="copy-text">
          <MenuItemIcon>
            <Icon name="copy" size={14} />
          </MenuItemIcon>
          Copy text
        </MenuItem>
      )}
      {m.target_id && (
        <MenuItem value="jump-target">
          <MenuItemIcon>
            <Icon name="cornerDownLeft" size={14} />
          </MenuItemIcon>
          Jump to target message
        </MenuItem>
      )}
      {m.media && (
        <MenuItem value="download">
          <MenuItemIcon>
            <Icon name="download" size={14} />
          </MenuItemIcon>
          Download media
        </MenuItem>
      )}
    </>
  )

  return (
    <Menu
      onAction={(action) => {
        if (action === 'open') onOpenDetail(m.id)
        else if (action === 'peek') app.setPeek({ type: 'message', source, message: m, key: `msg:${m.id}`, chatName: '' })
        else if (action === 'copy-id') app.copyId(m.id, 'Message ID')
        else if (action === 'copy-link') app.copyLink(link, 'Message link')
        else if (action === 'copy-text') app.copyText(m.text, 'Message text')
        else if (action === 'jump-target' && m.target_id) onJumpTarget(m.target_id)
        else if (action === 'download' && m.media) downloadMedia(source, chatId, m.id, m.media.file_name)
      }}
    >
      <MenuContextTrigger
                tabIndex={-1}
        className={`msg-row${isCursor ? ' cursor' : ''}${isSelected ? ' selected' : ''}${isFlash ? ' flash' : ''}${isOrphan ? ' orphan' : ''}${fromMe ? ' from-me' : ''}`}
        data-row-key={`msg:${m.id}`}
        data-msg-id={m.id}
        onMouseEnter={() => prefetchMessageDetail(source, chatId, m.id)}
        onClick={(e: React.MouseEvent) => onClick(m.id, e)}
      >
        <Avatar name={author} id={m.sender_id || m.id} size={26} />
        <div className="msg-main">
          <div className="msg-head">
            <span className="msg-author" style={{ color: `hsl(${hue} 45% var(--sender-l, 68%))` }} dir="auto">
              {author}
            </span>
            <span className="msg-time">{formatTime(m.timestamp_s)}</span>
            {fromMe && <span className="badge badge-soft badge-tiny">me</span>}
            {isOrphan && (
              <span className="badge badge-event">
                <Icon name={kindIcon(m.kind)} size={11} /> {kindLabel(m.kind)} event
              </span>
            )}
            {!isOrphan && item.type === 'message' && isRevoked(item) && <span className="badge badge-danger">deleted</span>}
            {!isOrphan && item.type === 'message' && item.edits.length > 0 && (
              <Menu>
                <MenuTrigger className="tag-btn">edited</MenuTrigger>
                <MenuContent className="menu" onClick={(e) => e.stopPropagation()}>
                  <MenuItem value="inspect" onSelect={() => onOpenDetail(m.id)}>
                    <MenuItemIcon>
                      <Icon name="messageSquare" size={14} />
                    </MenuItemIcon>
                    Inspect original message
                  </MenuItem>
                  <MenuSeparator />
                  {item.edits.map((e) => (
                    <MenuItem key={e.id} value={`edit:${e.id}`} label={singleLine(e.text)} onSelect={() => onOpenDetail(e.id)}>
                      <MenuItemIcon>
                        <Icon name="pencil" size={14} />
                      </MenuItemIcon>
                      <span className="menu-ellipsis" dir="auto">
                        {singleLine(e.text).slice(0, 44) || '(empty)'}
                      </span>
                      <span className="cmd-meta">{formatTime(e.timestamp_s)}</span>
                    </MenuItem>
                  ))}
                </MenuContent>
              </Menu>
            )}
            {isOrphan && (
              <button
                className="btn btn-xs"
                onClick={(e) => {
                  e.stopPropagation()
                  onOpenDetail(m.id)
                }}
              >
                Inspect event
              </button>
            )}
          </div>

          {isOrphan ? (
            <div className="msg-orphan-body">
              {m.kind === 'reaction' && (
                <span>
                  Reacted <span className="related-emoji">{m.text || '•'}</span> to message{' '}
                </span>
              )}
              {m.kind === 'edit' && <span>Edited message </span>}
              {m.kind === 'revoke' && <span>Revoked message </span>}
              <button
                className="link-btn mono"
                onClick={(e) => {
                  e.stopPropagation()
                  if (m.target_id) onJumpTarget(m.target_id)
                }}
              >
                {m.target_id || '(no target)'}
              </button>
              {m.kind === 'edit' && m.text && (
                <div className="msg-orphan-text" dir="auto">
                  {singleLine(m.text).slice(0, 140)}
                </div>
              )}
            </div>
          ) : (
            <>
              {item.type === 'message' && item.replyTargetId && (
                <button
                  className="reply-bar"
                  onClick={(e) => {
                    e.stopPropagation()
                    onJumpTarget(item.replyTargetId)
                  }}
                  title="Jump to replied message"
                >
                  <span className="reply-line" />
                  <Icon name="reply" size={12} />
                  {item.reply ? (
                    <>
                      <span className="reply-author" dir="auto">
                        {item.reply.from_me ? 'You' : item.reply.sender_name || item.reply.sender_id || 'Unknown'}
                      </span>
                      <span className="reply-text" dir="auto">
                        {item.reply.media && !item.reply.text
                          ? previewForMessage({ kind: item.reply.kind, text: '', file_name: item.reply.media.file_name })
                          : singleLine(item.reply.text).slice(0, 120)}
                      </span>
                    </>
                  ) : (
                    <span className="reply-text mono">Message {item.replyTargetId}</span>
                  )}
                </button>
              )}

              {item.type === 'message' && isRevoked(item) ? (
                <div className="msg-revoked">
                  <span>This message was deleted</span>
                  <Menu>
                    <MenuTrigger className="tag-btn">inspect</MenuTrigger>
                    <MenuContent className="menu" onClick={(e) => e.stopPropagation()}>
                      <MenuItem value="orig" onSelect={() => onOpenDetail(m.id)}>
                        <MenuItemIcon>
                          <Icon name="messageSquare" size={14} />
                        </MenuItemIcon>
                        Inspect original message
                      </MenuItem>
                      {item.revoke && (
                        <MenuItem value={`revoke:${item.revoke.id}`} onSelect={() => onOpenDetail(item.revoke!.id)}>
                          <MenuItemIcon>
                            <Icon name="trash" size={14} />
                          </MenuItemIcon>
                          Inspect revoke event
                        </MenuItem>
                      )}
                    </MenuContent>
                  </Menu>
                </div>
              ) : (
                <>
                  {m.media && (
                    <MediaBlock source={source} message={m} onOpen={() => app.openLightbox(source, m)} />
                  )}
                  {item.type === 'message' && displayText(item) && (
                    <div className="msg-text" dir="auto">
                      <Linkified text={displayText(item)} query={query} preserveNewlines />
                    </div>
                  )}
                  {item.type === 'message' && !m.media && !displayText(item) && !isRevoked(item) && (
                    <div className="msg-text muted small">
                      {previewForMessage({ kind: m.kind, text: '' }) || 'No content'}
                    </div>
                  )}
                </>
              )}

              {item.type === 'message' && item.reactions.length > 0 && (
                <div className="reaction-chips" onClick={(e) => e.stopPropagation()}>
                  {item.reactions.map((r) => (
                    <Menu key={r.emoji}>
                      <MenuTrigger
                        className="reaction-chip"
                        title={r.entries
                          .map((x) => (x.from_me ? 'You' : x.sender_name || x.sender_id || 'Unknown'))
                          .join(', ')}
                      >
                        <span>{r.emoji}</span>
                        {r.entries.length > 1 && <span className="reaction-count">{r.entries.length}</span>}
                      </MenuTrigger>
                      <MenuContent className="menu" onClick={(e) => e.stopPropagation()}>
                        {r.entries.map((x) => (
                          <MenuItem key={x.id} value={`reaction:${x.id}`} onSelect={() => onOpenDetail(x.id)}>
                            <MenuItemIcon>
                              <Icon name="smile" size={14} />
                            </MenuItemIcon>
                            <span dir="auto">{x.from_me ? 'You' : x.sender_name || x.sender_id || 'Unknown'}</span>
                            <span className="cmd-meta">{formatTime(x.timestamp_s)}</span>
                            <span className="cmd-meta">Inspect</span>
                          </MenuItem>
                        ))}
                      </MenuContent>
                    </Menu>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </MenuContextTrigger>
      <MenuContent className="menu" onClick={(e) => e.stopPropagation()}>{commonMenu}</MenuContent>
    </Menu>
  )
}

function ChatFilterPanel({
  source,
  filter,
  senders,
  onChange,
  onClear,
}: {
  source: string
  filter: ChatFilter
  senders: { id: string; label: string }[]
  onChange: (patch: Partial<ChatFilter>) => void
  onClear: () => void
}) {
  const [text, setText] = useState(filter.q)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setText(filter.q)
  }, [filter.q])

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  const applyText = (value: string) => {
    setText(value)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      if (value !== filter.q) onChange({ q: value })
    }, 220)
  }

  return (
    <div className="filter-panel">
      <PopoverTitle className="filter-title">Filter messages</PopoverTitle>
      <div className="filter-field">
        <label className="filter-label" htmlFor="chat-filter-q">
          Text
        </label>
        <Input
          id="chat-filter-q"
          type="text"
          placeholder="Search in this chat…"
          value={text}
          onChange={(e) => applyText(e.target.value)}
        />
      </div>
      <div className="filter-field">
        <div className="filter-label">Kind</div>
        <Listbox
          aria-label="Message kind"
          className="filter-listbox"
          value={filter.kind || '__all__'}
          onValueChange={(v) => {
            if (typeof v === 'string') onChange({ kind: v === '__all__' ? '' : v })
          }}
        >
          <ListboxItem value="__all__">
            All kinds
            <ListboxItemIndicator>
              <Icon name="check" size={12} />
            </ListboxItemIndicator>
          </ListboxItem>
          {KINDS.map((k) => (
            <ListboxItem key={k} value={k}>
              <Icon name={kindIcon(k)} size={12} /> {kindLabel(k)}
              <ListboxItemIndicator>
                <Icon name="check" size={12} />
              </ListboxItemIndicator>
            </ListboxItem>
          ))}
        </Listbox>
      </div>
      <div className="filter-field">
        <div className="filter-label">Sender</div>
        <Listbox
          aria-label="Message sender"
          className="filter-listbox"
          value={filter.sender || '__all__'}
          onValueChange={(v) => {
            if (typeof v === 'string') onChange({ sender: v === '__all__' ? '' : v })
          }}
        >
          <ListboxItem value="__all__">
            All senders
            <ListboxItemIndicator>
              <Icon name="check" size={12} />
            </ListboxItemIndicator>
          </ListboxItem>
          {senders.map((s) => (
            <ListboxItem key={s.id} value={s.id}>
              <span dir="auto">{s.label}</span>
              <ListboxItemIndicator>
                <Icon name="check" size={12} />
              </ListboxItemIndicator>
            </ListboxItem>
          ))}
        </Listbox>
      </div>
      <div className="filter-actions">
        <button className="btn btn-xs" onClick={onClear} disabled={!hasChatFilter(filter)}>
          Clear filters
        </button>
        <span className="muted small">{hasChatFilter(filter) ? 'Filters apply live' : ''}</span>
      </div>
      {/* source kept for parity with other filter panels */}
      <span hidden>{source}</span>
    </div>
  )
}

export function ChatView({ route }: { route: Extract<Route, { view: 'chat' }> }) {
  const { source, chatId } = route
  const app = useApp()
  const loc = useLocation()
  const isPhone = useIsPhone()
  const filter = route.filter
  const filtered = hasChatFilter(filter)
  const tKey = threadKey(chatId, filter)
  const thread = useStoreSelector((s) => s.data[source]?.threads[tKey])
  const threadError = useStoreSelector((s) => s.data[source]?.threadErrors[tKey])
  const sourceExists = useStoreSelector((s) => s.sources.some((x) => x.name === source))
  const chat: Chat | null = useStoreSelector((s) => s.data[source]?.chats?.find((c) => c.id === chatId) ?? null)

  const chatName = chat?.name || thread?.messages[0]?.chat_name || chatId

  // Local UI state
  const [cursor, setCursor] = useState<string | null>(() => getViewState<Saved>(loc.key)?.cursor ?? null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [flashId, setFlashId] = useState<string | null>(null)
  const [filterOpen, setFilterOpen] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const preserveRef = useRef<{ height: number; top: number } | null>(null)
  const didInit = useRef(false)
  const handledTarget = useRef<string | null>(null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scrollSaveRaf = useRef<number | null>(null)
  const restoreTarget = useRef<number | null>(null)
  const atBottomRef = useRef(true)
  // Keep the initial landing pinned to the newest message while lazy images expand the thread,
  // until the user scrolls or moves the cursor.
  const pinBottomRef = useRef(true)
  const lastNewestId = useRef<string | null>(null)

  const filterKey = `${filter.q}\u0000${filter.kind}\u0000${filter.sender}`

  // Load the thread (and the window around a deep-linked message / jump target).
  useEffect(() => {
    if (!sourceExists) return
    const target = route.messageId || route.jump || null
    void ensureThread(source, chatId, filter, target)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, chatId, filterKey, sourceExists, route.messageId ? 'm' : '', route.jump ? 'j' : ''])

  // When a deep-linked message or the jump target changes, load its window if missing.
  useEffect(() => {
    const target = route.jump || route.messageId
    if (!target || !thread?.loadedInitial) return
    if (thread.messages.some((m) => m.id === target)) return
    void loadAround(source, chatId, target, filter)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.jump, route.messageId, source, chatId, filterKey, thread?.loadedInitial])

  useEffect(() => {
    setFilterOpener(() => setFilterOpen(true))
    return () => setFilterOpener(null)
  }, [chatId])

  const filterAnchorRef = useRef<HTMLSpanElement | null>(null)
  useEffect(() => {
    if (!isPhone) return
    setFilterAnchor(filterAnchorRef.current)
    return () => setFilterAnchor(null)
  }, [isPhone])

  useEffect(() => {
    return () => {
      if (flashTimer.current) clearTimeout(flashTimer.current)
      if (scrollSaveRaf.current != null) cancelAnimationFrame(scrollSaveRaf.current)
    }
  }, [])

  const folded = useMemo(() => foldMessages(thread?.messages ?? []), [thread?.messages])
  const items = folded.items
  const dayGroups = useMemo(() => groupItemsByDay(items, app.now), [items, app.now])
  const flatIds = useMemo(() => items.map((it) => it.message.id), [items])

  const byId = folded.byId

  // Replies and reaction/edit/revoke rows can point at a message older than the loaded page.
  // Fetch those targets by id with /api/message so replies quote the real message and event
  // rows fold into their target instead of showing as standalone rows.
  const targetFetch = useRef({ scope: '', inFlight: new Set<string>(), failed: new Set<string>(), count: 0 })
  useEffect(() => {
    if (!thread?.loadedInitial) return
    const scope = `${source}\u0000${chatId}\u0000${filterKey}`
    const tf = targetFetch.current
    if (tf.scope !== scope) {
      tf.scope = scope
      tf.inFlight = new Set()
      tf.failed = new Set()
      tf.count = 0
    }
    const have = new Set(thread.messages.map((m) => m.id))
    const missing = new Set<string>()
    for (const m of thread.messages) {
      if (m.target_id && !have.has(m.target_id) && !tf.inFlight.has(m.target_id) && !tf.failed.has(m.target_id)) {
        missing.add(m.target_id)
      }
    }
    const budget = Math.max(0, 80 - tf.count)
    const ids = [...missing].slice(0, budget)
    if (!ids.length) return
    for (const id of ids) {
      tf.inFlight.add(id)
      tf.count++
    }
    const snapshot = thread.messages
    void (async () => {
      const fetched: Message[] = []
      const queue = [...ids]
      const worker = async () => {
        while (queue.length) {
          const id = queue.shift()!
          try {
            const d = await getMessageDetail(source, chatId, id)
            fetched.push({
              id: d.id,
              chat_id: d.chat_id,
              chat_name: d.chat_name,
              sender_id: d.sender_id,
              sender_name: d.sender_name,
              from_me: d.from_me,
              timestamp_s: d.timestamp_s,
              kind: d.kind,
              text: d.text,
              target_id: d.target_id,
              media: d.media,
            })
          } catch {
            tf.failed.add(id)
          } finally {
            tf.inFlight.delete(id)
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(6, queue.length) }, () => worker()))
      if (targetFetch.current.scope !== scope || !fetched.length) return
      const el = scrollRef.current
      const oldest = snapshot.reduce((min, m) => Math.min(min, m.timestamp_s), Number.POSITIVE_INFINITY)
      if (el && fetched.some((m) => m.timestamp_s < oldest)) {
        preserveRef.current = { height: el.scrollHeight, top: el.scrollTop }
      }
      mergeThreadMessages(source, chatId, filter, fetched)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread?.loadedInitial, thread?.messages, source, chatId, filterKey])

  const saveView = useCallback(() => {
    saveViewState(loc.key, {
      cursor,
      scrollTop: scrollRef.current?.scrollTop ?? 0,
    } satisfies Saved)
  }, [loc.key, cursor])

  useEffect(() => {
    // Before the first scroll restore runs, the scroll container is still at 0; do not
    // overwrite the saved scroll position with that placeholder.
    if (!didInit.current) return
    saveView()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, loc.key])

  const scrollToMessage = useCallback((id: string, flash = true): boolean => {
    const el = scrollRef.current
    if (!el) return false
    pinBottomRef.current = false
    const target = el.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(id)}"]`)
    if (!target) return false
    const r = target.getBoundingClientRect()
    const c = el.getBoundingClientRect()
    const fullyVisible = r.top >= c.top + 36 && r.bottom <= c.bottom - 12
    if (!fullyVisible) {
      const top = el.scrollTop + (r.top - c.top) - Math.min(120, Math.max(24, el.clientHeight * 0.28))
      el.scrollTop = Math.max(0, top)
    }
    if (flash) {
      setFlashId(id)
      if (flashTimer.current) clearTimeout(flashTimer.current)
      flashTimer.current = setTimeout(() => setFlashId(null), 1400)
    }
    return true
  }, [])

  // Restore / initial scroll when a view entry is revisited (back/forward).
  useEffect(() => {
    const el = scrollRef.current
    const saved = getViewState<Saved>(loc.key)
    if (saved) {
      setCursor(saved.cursor)
      if (el && didInit.current) {
        pinBottomRef.current = false
        el.scrollTop = saved.scrollTop
        atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 48
      }
    }
  }, [loc.key])

  // Crossing the phone/desktop breakpoint remounts the thread DOM; keep its scroll position.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !didInit.current) return
    const saved = getViewState<Saved>(loc.key)
    const top = saved ? saved.scrollTop : el.scrollHeight
    pinBottomRef.current = !saved
    el.scrollTop = top
    restoreTarget.current = saved ? saved.scrollTop : null
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 48
    window.setTimeout(() => {
      if (restoreTarget.current === top) restoreTarget.current = null
    }, 2000)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPhone])

  // Images in the thread may not have laid out yet when a saved scroll position is restored.
  // Re-apply the target scroll as they load, until the user moves or a couple of seconds pass.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const reapply = () => {
      const target = restoreTarget.current
      if (target == null) return
      if (Math.abs(el.scrollTop - target) > 2) {
        el.scrollTop = target
        saveViewState(loc.key, { scrollTop: el.scrollTop, cursor: cursorRef.current } satisfies Saved)
      }
    }
    const onLoad = () => reapply()
    el.addEventListener('load', onLoad, true)
    const inner = el.firstElementChild
    const ro = inner ? new ResizeObserver(reapply) : null
    if (inner && ro) ro.observe(inner)
    return () => {
      el.removeEventListener('load', onLoad, true)
      ro?.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.key, thread?.loadedInitial])

  // Initial scroll: deep-linked target, saved scroll position, or the newest message.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !thread?.loadedInitial) return
    const target = route.jump || route.messageId
    const targetTag = target ? `${loc.key}:${target}` : null
    if (target && targetTag && handledTarget.current !== targetTag) {
      if (scrollToMessage(target, true)) {
        handledTarget.current = targetTag
        didInit.current = true
        setCursor((c) => c ?? target)
      }
      return
    }
    if (!didInit.current) {
      const saved = getViewState<Saved>(loc.key)
      if (saved) {
        pinBottomRef.current = false
        el.scrollTop = saved.scrollTop
        restoreTarget.current = saved.scrollTop
        window.setTimeout(() => {
          if (restoreTarget.current === saved.scrollTop) restoreTarget.current = null
        }, 2500)
        setCursor(saved.cursor)
        saveViewState(loc.key, { scrollTop: saved.scrollTop, cursor: saved.cursor } satisfies Saved)
      } else {
        pinBottomRef.current = true
        el.scrollTop = el.scrollHeight
        saveViewState(loc.key, { scrollTop: el.scrollTop, cursor: cursorRef.current } satisfies Saved)
      }
      atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 48
      didInit.current = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread?.loadedInitial, thread?.messages.length, route.jump, route.messageId, loc.key])

  // Preserve the scroll anchor when older messages are prepended.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !preserveRef.current) return
    const p = preserveRef.current
    preserveRef.current = null
    restoreTarget.current = null
    pinBottomRef.current = false
    el.scrollTop = p.top + (el.scrollHeight - p.height)
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 48
  }, [thread?.messages.length])

  // Keep the thread pinned to the bottom while it is at the bottom (images loading, new rows).
  useEffect(() => {
    const el = scrollRef.current
    const inner = el?.firstElementChild
    if (!el || !inner) return
    const ro = new ResizeObserver(() => {
      if (!didInit.current || restoreTarget.current != null || preserveRef.current != null) return
      if (pinBottomRef.current || atBottomRef.current) {
        el.scrollTop = el.scrollHeight
        if (pinBottomRef.current) atBottomRef.current = true
      }
    })
    ro.observe(inner)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, filterKey, thread?.loadedInitial])

  // Follow new messages while the thread is at the bottom; stay put when scrolled up.
  useEffect(() => {
    const newest = thread?.messages[0]?.id ?? null
    if (lastNewestId.current === null) {
      lastNewestId.current = newest
      return
    }
    if (newest && newest !== lastNewestId.current) {
      lastNewestId.current = newest
      const el = scrollRef.current
      if (el && didInit.current && (pinBottomRef.current || atBottomRef.current) && !preserveRef.current) {
        restoreTarget.current = null
        el.scrollTop = el.scrollHeight
      }
    }
  }, [thread?.messages])

  const onScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    if (scrollSaveRaf.current != null) return
    scrollSaveRaf.current = requestAnimationFrame(() => {
      scrollSaveRaf.current = null
      const e = scrollRef.current
      if (!e) return
      if (pinBottomRef.current) {
        atBottomRef.current = true
        if (e.scrollHeight - e.scrollTop - e.clientHeight > 1) e.scrollTop = e.scrollHeight
      } else {
        atBottomRef.current = e.scrollHeight - e.scrollTop - e.clientHeight <= 48
      }
      saveViewState(loc.key, { scrollTop: e.scrollTop, cursor: cursorRef.current } satisfies Saved)
      const t = getState().data[source]?.threads[tKey]
      if (!t) return
      if (e.scrollTop < 400 && t.next && !t.loadingOlder && !t.exhaustedOlder) {
        preserveRef.current = { height: e.scrollHeight, top: e.scrollTop }
        void loadOlder(source, chatId, filter)
      } else if (e.scrollHeight - e.scrollTop - e.clientHeight < 240 && t.prev && !t.loadingNewer && !t.exhaustedNewer) {
        void loadNewer(source, chatId, filter)
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, chatId, filterKey, loc.key])

  const cursorRef = useRef(cursor)
  cursorRef.current = cursor

  const baseUrl = useCallback(
    (keep?: { filter?: ChatFilter }) =>
      routeToUrl({ view: 'chat', source, chatId, messageId: null, filter: keep?.filter ?? filter, jump: null }),
    [source, chatId, filterKey]
  )

  const openDetail = useCallback(
    (id: string) => {
      if (!id) return
      const url = routeToUrl({ view: 'chat', source, chatId, messageId: id, filter, jump: null })
      if (route.messageId) {
        // Already inspecting a message: replace the detail entry (openedFrom stays the chat entry).
        navigate(url, { replace: true })
      } else {
        navigate(url, { openedFrom: loc.key })
      }
      setCursor(id)
    },
    [source, chatId, filter, loc.key, route.messageId]
  )

  const closeDetailPanel = useCallback(() => {
    closeDetail(baseUrl())
  }, [baseUrl])

  const goBackToChats = useCallback(() => {
    if (loc.openedFrom) window.history.back()
    else navigate(`/s/${encodeURIComponent(source)}/chats`, { replace: true })
  }, [loc.openedFrom, source])

  const jumpToTarget = useCallback(
    async (id: string) => {
      if (!id) return
      setCursor(id)
      if (scrollToMessage(id, true)) {
        prefetchMessageDetail(source, chatId, id)
        return
      }
      await loadAround(source, chatId, id, filter)
      requestAnimationFrame(() => {
        scrollToMessage(id, true)
      })
    },
    [scrollToMessage, source, chatId, filter]
  )

  const moveCursor = useCallback(
    (delta: number, openAfter = false) => {
      blurActiveIfNotInput()
      restoreTarget.current = null
      pinBottomRef.current = false
      if (!flatIds.length) return
      const idx = cursor ? flatIds.indexOf(cursor) : -1
      let next = idx + delta
      if (idx < 0) next = delta > 0 ? 0 : flatIds.length - 1
      next = Math.max(0, Math.min(flatIds.length - 1, next))
      const id = flatIds[next]!
      setCursor(id)
      setAnchor(id)
      prefetchMessageDetail(source, chatId, id)
      // Ensure the row is rendered (it may be beyond the loaded window).
      if (!scrollToMessage(id, true)) void jumpToTarget(id)
      if (openAfter) openDetail(id)
    },
    [flatIds, cursor, scrollToMessage, jumpToTarget, openDetail, source, chatId]
  )

  const handleRowClick = useCallback(
    (id: string, e: React.MouseEvent) => {
      if (e.shiftKey) {
        const a = anchor ?? id
        const ia = flatIds.indexOf(a)
        const ib = flatIds.indexOf(id)
        setSelected((prev) => {
          const next = new Set(prev)
          if (ia >= 0 && ib >= 0) {
            const [lo, hi] = ia < ib ? [ia, ib] : [ib, ia]
            for (let i = lo; i <= hi; i++) next.add(flatIds[i]!)
          } else next.add(id)
          return next
        })
        setCursor(id)
        return
      }
      if (e.metaKey || e.ctrlKey) {
        setSelected((prev) => {
          const next = new Set(prev)
          if (next.has(id)) next.delete(id)
          else next.add(id)
          return next
        })
        setCursor(id)
        return
      }
      setCursor(id)
      setAnchor(id)
      openDetail(id)
    },
    [anchor, flatIds, openDetail]
  )

  const senders = useMemo(() => {
    const map = new Map<string, string>()
    for (const m of thread?.messages ?? []) {
      if (!m.sender_id) continue
      if (!map.has(m.sender_id)) map.set(m.sender_id, m.from_me ? 'You' : m.sender_name || m.sender_id)
    }
    if (filter.sender && !map.has(filter.sender)) map.set(filter.sender, filter.sender)
    return [...map.entries()].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label))
  }, [thread?.messages, filter.sender])

  const applyFilter = useCallback(
    (patch: Partial<ChatFilter>) => {
      const next: ChatFilter = { ...filter, ...patch }
      navigate(routeToUrl({ view: 'chat', source, chatId, messageId: null, filter: next, jump: null }), { replace: true })
    },
    [filter, source, chatId]
  )

  const clearFilter = useCallback(() => {
    navigate(routeToUrl({ view: 'chat', source, chatId, messageId: null, filter: EMPTY_CHAT_FILTER, jump: null }), { replace: true })
  }, [source, chatId])

  // Shortcuts
  useShortcut('j', () => moveCursor(1), { description: 'Next message' })
  useShortcut('k', () => moveCursor(-1), { description: 'Previous message' })
  useShortcut('down', () => moveCursor(1), { description: 'Next message' })
  useShortcut('up', () => moveCursor(-1), { description: 'Previous message' })
  useShortcut('shift+j', () => moveCursor(1, true), { description: 'Inspect next message' })
  useShortcut('shift+k', () => moveCursor(-1, true), { description: 'Inspect previous message' })
  const openFocused = useCallback(() => {
    if (cursor) openDetail(cursor)
  }, [cursor, openDetail])
  useShortcut('enter', openFocused, { description: 'Inspect message' })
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
  }, { description: 'Select message' })
  useShortcut('mod+a', () => setSelected(new Set(flatIds)), { description: 'Select all messages' })
  useShortcut('space', () => {
    if (!cursor) return
    const m = byId.get(cursor)
    if (m) app.setPeek({ type: 'message', source, message: m, key: `msg:${m.id}`, chatName })
  }, { description: 'Peek message' })
  useShortcut('f', () => setFilterOpen(true), { description: 'Filter messages' })
  useShortcut('shift+f', () => clearFilter(), { description: 'Clear all filters' })
  useShortcut(
    'escape',
    () => {
      if (route.messageId) {
        closeDetailPanel()
      } else if (selected.size) {
        setSelected(new Set())
      } else if (loc.openedFrom) {
        // Opened from a list: return to that history entry so its cursor and scroll come back.
        window.history.back()
      } else {
        navigate(`/s/${encodeURIComponent(source)}/chats`)
      }
    },
    { description: 'Close detail / go back', allowInInput: false }
  )

  // Focus for cmd+K and copy shortcuts
  const focusItemId = route.messageId ?? cursor
  const focusMsg = focusItemId ? byId.get(focusItemId) ?? null : null
  const focusState: FocusState = useMemo(() => {
    const m = focusMsg
    if (!m) return { item: null, link: null, selectedCount: selected.size, selectedKeys: [...selected], source }
    return {
      item: {
        kind: 'message',
        source,
        chatId,
        chatName,
        id: m.id,
        text: m.text,
        msgKind: m.kind,
        targetId: m.target_id,
        hasMedia: Boolean(m.media),
        fileName: m.media?.file_name,
      },
      link: `/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(chatId)}?m=${encodeURIComponent(m.id)}`,
      selectedCount: selected.size,
      selectedKeys: [...selected],
      source,
    }
  }, [focusMsg, selected, source, chatId, chatName])
  useFocusEffect(focusState, [focusState])

  // Keep the cursor visible on first load when deep-linked.
  const header = (
    <div className="chat-header">
      {isPhone && (
        <button className="icon-btn mobile-back" aria-label="Back to chats" onClick={goBackToChats}>
          <Icon name="chevronLeft" size={18} />
        </button>
      )}
      <Avatar name={chatName} id={chatId} size={isPhone ? 26 : 22} group={chat?.is_group} />
      <div className="chat-header-title">
        <span className="chat-header-name" dir="auto">
          {chatName}
        </span>
        <span className="chat-header-meta">
          {chat?.is_group ? 'Group' : 'Direct'} · {chat ? `${chat.message_count} messages` : thread ? `${thread.messages.length} loaded` : ''}
          {filtered ? ' · filtered' : ''}
        </span>
      </div>
      <div className="chat-header-actions">
        {thread?.loadingOlder && <span className="muted small delayed-fade">loading older…</span>}
        {isPhone ? (
          <>
            <button className="icon-btn" aria-label="Chat info" onClick={() => setInfoOpen(true)}>
              <Icon name="info" size={17} />
            </button>
            <span ref={filterAnchorRef} className="chat-actions-anchor">
              <Menu
                onAction={(action) => {
                  if (action === 'nav') app.toggleSidebar()
                  else if (action === 'search') navigate(`/s/${encodeURIComponent(source)}/search`)
                  else if (action === 'filter') setFilterOpen(true)
                  else if (action === 'display') app.openCommand('display')
                  else if (action === 'favorite') app.toggleFavorite(source, 'chat', chatId)
                  else if (action === 'copy-id') app.copyId(chatId, 'Chat ID')
                  else if (action === 'copy-link')
                    app.copyLink(`/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(chatId)}`, 'Chat link')
                }}
              >
                <MenuTrigger className="icon-btn" aria-label="Chat actions">
                  <Icon name="ellipsis" size={18} />
                </MenuTrigger>
                <MenuContent side="bottom" align="end" sideOffset={6} className="menu">
                  <MenuItem value="nav">
                    <MenuItemIcon>
                      <Icon name="panelLeft" size={14} />
                    </MenuItemIcon>
                    Open navigation
                  </MenuItem>
                  <MenuItem value="search">
                    <MenuItemIcon>
                      <Icon name="search" size={14} />
                    </MenuItemIcon>
                    Search
                  </MenuItem>
                  <MenuItem value="filter">
                    <MenuItemIcon>
                      <Icon name="filter" size={14} />
                    </MenuItemIcon>
                    Filter messages
                  </MenuItem>
                  <MenuItem value="display">
                    <MenuItemIcon>
                      <Icon name="sliders" size={14} />
                    </MenuItemIcon>
                    Display options
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem value="favorite">
                    <MenuItemIcon>
                      <Icon name="star" size={14} />
                    </MenuItemIcon>
                    {app.isFavorite(source, 'chat', chatId) ? 'Remove from favorites' : 'Add to favorites'}
                  </MenuItem>
                  <MenuItem value="copy-id">
                    <MenuItemIcon>
                      <Icon name="copy" size={14} />
                    </MenuItemIcon>
                    Copy chat ID
                  </MenuItem>
                  <MenuItem value="copy-link">
                    <MenuItemIcon>
                      <Icon name="link" size={14} />
                    </MenuItemIcon>
                    Copy link to chat
                  </MenuItem>
                </MenuContent>
              </Menu>
            </span>
          </>
        ) : (
          <>
            {route.messageId && (
              <Tooltip>
                <TooltipTrigger className="icon-btn" aria-label="Chat info" onClick={closeDetailPanel}>
                  <Icon name="info" size={15} />
                </TooltipTrigger>
                <TooltipContent side="bottom">Chat info</TooltipContent>
              </Tooltip>
            )}
            <Tooltip shortcut="[">
              <TooltipTrigger
                className={`icon-btn${app.isFavorite(source, 'chat', chatId) ? ' is-fav' : ''}`}
                aria-label="Toggle favorite"
                onClick={() => app.toggleFavorite(source, 'chat', chatId)}
              >
                <Icon name="star" size={15} />
              </TooltipTrigger>
              <TooltipContent side="bottom">Favorite chat</TooltipContent>
            </Tooltip>
          </>
        )}
      </div>
    </div>
  )

  if (!thread || (!thread.loadedInitial && !thread.messages.length)) {
    return (
      <div className="view view-chat">
        {threadError ? (
          <EmptyState icon="alert" title="Could not load messages">
            {threadError}
          </EmptyState>
        ) : (
          <EmptyState icon="messageSquare" title="Loading conversation" delayed>
            Reading messages from the archive…
          </EmptyState>
        )}
      </div>
    )
  }

  const threadPane = (
    <div className="chat-thread-pane">
      {header}
      <Popover open={filterOpen} onOpenChange={(next) => setFilterOpen(next)}>
        <PopoverContent
          anchor={getFilterAnchor()}
          side="bottom"
          align="end"
          sideOffset={6}
          className="filter-pop"
          initialFocus="auto"
        >
          <ChatFilterPanel source={source} filter={filter} senders={senders} onChange={applyFilter} onClear={clearFilter} />
        </PopoverContent>
      </Popover>
      <div
        className="thread-scroll"
        ref={scrollRef}
        onScroll={onScroll}
        onWheel={() => {
          pinBottomRef.current = false
        }}
        onTouchStart={() => {
          pinBottomRef.current = false
        }}
        onPointerDown={() => {
          pinBottomRef.current = false
        }}
        onKeyDown={(e) => {
          if (['PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) pinBottomRef.current = false
        }}
        tabIndex={0}
      >
        <div className="thread-inner">
          {thread.next && (
            <div className="thread-top-hint muted small delayed-fade">
              {thread.loadingOlder ? 'Loading older messages…' : 'Scroll up for older messages'}
            </div>
          )}
          {!items.length ? (
            <EmptyState
              icon={filtered ? 'filter' : 'messageSquare'}
              title={filtered ? 'No messages match this filter' : 'No messages in this chat'}
            >
              {filtered ? (
                <button className="btn btn-xs" onClick={clearFilter}>
                  Clear filters
                </button>
              ) : null}
            </EmptyState>
          ) : (
            dayGroups.map((day) => (
              <Fragment key={day.key}>
                <div className="day-sep">
                  <span>{day.label}</span>
                </div>
                {day.items.map((item) => (
                  <ThreadRow
                    key={item.message.id}
                    source={source}
                    chatId={chatId}
                    item={item}
                    query={filter.q}
                    isCursor={cursor === item.message.id}
                    isSelected={selected.has(item.message.id)}
                    isFlash={flashId === item.message.id}
                    onClick={handleRowClick}
                    onOpenDetail={openDetail}
                    onJumpTarget={jumpToTarget}
                  />
                ))}
              </Fragment>
            ))
          )}
          {threadError && <div className="error-text small">{threadError}</div>}
        </div>
      </div>
    </div>
  )

  const detailPane = route.messageId ? (
    <MessageDetail
      source={source}
      chatId={chatId}
      messageId={route.messageId}
      messages={thread.messages}
      chatName={chatName}
      onJumpTarget={jumpToTarget}
      onInspect={(id) => {
        setCursor(id)
        openDetail(id)
      }}
      onClose={closeDetailPanel}
    />
  ) : (
    <ChatInfo
      source={source}
      chatId={chatId}
      chat={chat}
      messages={thread.messages}
      onClose={isPhone ? () => setInfoOpen(false) : undefined}
    />
  )

  if (isPhone) {
    const detailShown = Boolean(route.messageId) || infoOpen
    return (
      <div className="view view-chat">
        <div className={`chat-mobile-pane${detailShown ? ' has-detail' : ''}`}>
          {threadPane}
          {detailShown ? detailPane : null}
        </div>
      </div>
    )
  }

  return (
    <div className="view view-chat">
      <Resizable className="chat-split" autoSaveId="itsmine-chat-split" defaultLayout={[60, 40]}>
        <ResizablePanel id="chat-thread" defaultSize={60} minSize="260px">
          {threadPane}
        </ResizablePanel>
        <ResizableHandle aria-label="Resize detail panel" className="resize-handle" />
        <ResizablePanel id="chat-detail" defaultSize={40} minSize="240px" maxSize={68}>
          {detailPane}
        </ResizablePanel>
      </Resizable>
    </div>
  )
}

import { useMemo } from 'react'
import { useApp } from '../context'
import { Icon } from '../icons'
import { navigate } from '../lib/router'
import { formatDateTime, formatRelative, formatUnix, kindLabel } from '../lib/format'
import type { Chat, Message } from '../lib/types'
import { Avatar } from './Avatar'
import { previewForMessage } from '../lib/text'

export function ChatInfo({
  source,
  chatId,
  chat,
  messages,
  onClose,
}: {
  source: string
  chatId: string
  chat: Chat | null
  messages: Message[]
  onClose?: () => void
}) {
  const app = useApp()
  const name = chat?.name || messages[0]?.chat_name || chatId
  const isFav = app.isFavorite(source, 'chat', chatId)
  const link = `/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(chatId)}`

  const senders = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number; fromMe: boolean }>()
    for (const m of messages) {
      if (m.kind === 'reaction' || m.kind === 'edit' || m.kind === 'revoke') continue
      const id = m.from_me ? '__me__' : m.sender_id || '__unknown__'
      const cur = map.get(id)
      if (cur) cur.count++
      else
        map.set(id, {
          id: m.from_me ? '__me__' : m.sender_id,
          name: m.from_me ? 'You' : m.sender_name || m.sender_id || 'Unknown sender',
          count: 1,
          fromMe: m.from_me,
        })
    }
    return [...map.values()].sort((a, b) => b.count - a.count)
  }, [messages])

  const lastTs = chat?.last_message_s ?? messages[0]?.timestamp_s ?? 0
  const preview = chat?.preview ?? null

  return (
    <div className="detail-panel">
      <div className="detail-head">
        <div className="detail-title-row">
          {onClose && (
            <button className="icon-btn mobile-back" aria-label="Back to chat" onClick={onClose}>
              <Icon name="chevronLeft" size={18} />
            </button>
          )}
          <span className="detail-title" dir="auto">
            Chat info
          </span>
        </div>
        <div className="detail-head-actions">
          {onClose && (
            <button className="icon-btn detail-close" aria-label="Close chat info" onClick={onClose}>
              <Icon name="x" size={14} />
            </button>
          )}
          <button
            className={`icon-btn${isFav ? ' is-fav' : ''}`}
            aria-label={isFav ? 'Remove from favorites' : 'Add to favorites'}
            title={isFav ? 'Remove from favorites' : 'Add to favorites'}
            onClick={() => app.toggleFavorite(source, 'chat', chatId)}
          >
            <Icon name="star" size={14} />
          </button>
          <button className="icon-btn" aria-label="Copy chat ID" title="Copy chat ID (⌘.)" onClick={() => app.copyId(chatId, 'Chat ID')}>
            <Icon name="copy" size={14} />
          </button>
          <button className="icon-btn" aria-label="Copy link" title="Copy link (⌘⇧,)" onClick={() => app.copyLink(link, 'Chat link')}>
            <Icon name="link" size={14} />
          </button>
        </div>
      </div>
      <div className="detail-body">
        <div className="chat-info-head">
          <Avatar name={name} id={chatId} size={36} group={chat?.is_group} />
          <div className="chat-info-title">
            <strong dir="auto">{name}</strong>
            <span>{chat?.is_group ? 'Group chat' : 'Direct chat'}</span>
          </div>
        </div>
        <dl className="props">
          <dt>Chat ID</dt>
          <dd className="mono">{chatId}</dd>
          <dt>Type</dt>
          <dd>{chat ? (chat.is_group ? 'Group' : 'Direct') : 'Unknown (not in chat list)'}</dd>
          <dt>Messages</dt>
          <dd>{chat ? `${chat.message_count} archived` : `${messages.length} loaded`}</dd>
          <dt>Last activity</dt>
          <dd>
            {lastTs ? (
              <>
                <div>{formatDateTime(lastTs)}</div>
                <div className="muted small">
                  {formatRelative(lastTs, app.now)} · unix {formatUnix(lastTs)}
                </div>
              </>
            ) : (
              <span className="muted">—</span>
            )}
          </dd>
          <dt>Preview</dt>
          <dd>
            {preview ? (
              <span dir="auto">
                <span className="badge badge-soft">{kindLabel(preview.kind)}</span>{' '}
                {preview.from_me ? 'You: ' : preview.sender_name ? preview.sender_name + ': ' : ''}
                {preview.text || previewForMessage({ kind: preview.kind, text: '' })}
              </span>
            ) : (
              <span className="muted">—</span>
            )}
          </dd>
          <dt>Favorite</dt>
          <dd>{isFav ? 'Yes' : 'No'}</dd>
        </dl>

        <section className="detail-section">
          <h4>Participants seen in loaded messages</h4>
          {senders.length ? (
            <div className="related-list">
              {senders.map((s) => (
                <div key={s.id} className="related-row static">
                  <Avatar name={s.name} id={s.id} size={18} />
                  <span className="related-main" dir="auto">
                    {s.name}
                    <span className="muted small"> · {s.count} messages</span>
                  </span>
                  {!s.fromMe && (
                    <button
                      className="btn btn-xs"
                      title="Search messages from this sender in this chat"
                      onClick={() =>
                        navigate(
                          `/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(chatId)}?sender=${encodeURIComponent(s.id)}`
                        )
                      }
                    >
                      <Icon name="filter" size={11} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="muted small">No messages loaded yet.</div>
          )}
        </section>

        <section className="detail-section chat-info-tips">
          <h4>Tips</h4>
          <p className="small muted">
            Press <span className="kbd">j</span>/<span className="kbd">k</span> to move through messages,{' '}
            <span className="kbd">Enter</span> to inspect raw bytes, <span className="kbd">f</span> to filter the thread.
          </p>
        </section>
      </div>
    </div>
  )
}

import { useEffect, useMemo, useState } from 'react'
import { useApp } from '../context'
import { Icon, kindIcon } from '../icons'
import { mediaUrl } from '../lib/api'
import { getMessageDetail, prefetchMessageDetail } from '../lib/detailCache'
import { formatBytes, formatDateTime, formatRelative, formatTime, formatUnix, kindLabel } from '../lib/format'
import { base64ToBytes, bytesToBase64, hexDumpLines } from '../lib/hex'
import { downloadMedia, isAudioMime, isImageMime, isVideoMime } from '../lib/media'
import { singleLine } from '../lib/text'
import type { Message, MessageDetail as MessageDetailType } from '../lib/types'
import { Linkified } from './Linkified'
import { Avatar } from './Avatar'

function HexDump({ rawBase64 }: { rawBase64: string }) {
  const app = useApp()
  const bytes = useMemo(() => base64ToBytes(rawBase64), [rawBase64])
  const [showAll, setShowAll] = useState(false)
  const limit = 1024
  const shown = showAll ? bytes : bytes.subarray(0, limit)
  const lines = useMemo(() => hexDumpLines(shown), [shown])
  if (!bytes.length) return <div className="muted small">No raw bytes stored.</div>
  return (
    <div className="hex">
      <div className="hex-meta">
        <span>
          {bytes.length} bytes · base64 {rawBase64.length} chars
        </span>
        <span className="hex-actions">
          <button className="btn btn-xs" onClick={() => app.copyText(rawBase64, 'Base64')}>
            Copy base64
          </button>
          <button
            className="btn btn-xs"
            onClick={() => app.copyText(Array.from(shown, (b) => b.toString(16).padStart(2, '0')).join(' '), 'Hex')}
          >
            Copy hex
          </button>
        </span>
      </div>
      <pre className="hex-pre" tabIndex={0}>
        {lines.map((l) => (
          <span key={l.offset} className="hex-line">
            <span className="hex-off">{l.offset}</span>
            <span className="hex-bytes">{l.hex.padEnd(48)}</span>
            <span className="hex-ascii">{l.ascii}</span>
            {'\n'}
          </span>
        ))}
      </pre>
      {bytes.length > limit && (
        <button className="btn btn-xs" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Show first 1 KB' : `Show all ${bytes.length} bytes`}
        </button>
      )}
    </div>
  )
}

export function MessageDetail({
  source,
  chatId,
  messageId,
  messages,
  chatName,
  onJumpTarget,
  onInspect,
  onClose,
}: {
  source: string
  chatId: string
  messageId: string
  messages: Message[]
  chatName: string
  onJumpTarget: (id: string) => void
  onInspect: (id: string) => void
  onClose: () => void
}) {
  const app = useApp()
  const msg = useMemo(() => messages.find((m) => m.id === messageId) ?? null, [messages, messageId])
  const [detail, setDetail] = useState<MessageDetailType | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    setErr(null)
    setDetail(null)
    getMessageDetail(source, chatId, messageId)
      .then((d) => {
        if (alive) setDetail(d)
      })
      .catch((e: Error) => {
        if (alive) setErr(e.message || 'Failed to load raw message')
      })
    return () => {
      alive = false
    }
  }, [source, chatId, messageId, tick])

  useEffect(() => {
    if (msg) prefetchMessageDetail(source, chatId, msg.id)
  }, [source, chatId, msg])

  const related = useMemo(() => {
    if (!msg) return { reactions: [] as Message[], edits: [] as Message[], revokes: [] as Message[], target: null as Message | null }
    const reactions = messages.filter((m) => m.kind === 'reaction' && m.target_id === msg.id)
    const edits = messages.filter((m) => m.kind === 'edit' && m.target_id === msg.id)
    const revokes = messages.filter((m) => m.kind === 'revoke' && m.target_id === msg.id)
    const target = msg.target_id ? messages.find((m) => m.id === msg.target_id) ?? null : null
    return { reactions, edits, revokes, target }
  }, [messages, msg])

  if (!msg) {
    return (
      <div className="detail-panel">
        <div className="detail-head">
          <div className="detail-title-row">
            <button className="icon-btn mobile-back" aria-label="Back to chat" onClick={onClose}>
              <Icon name="chevronLeft" size={18} />
            </button>
            <span className="detail-title muted">Message</span>
          </div>
          <div className="detail-head-actions">
            <button className="icon-btn detail-close" aria-label="Close message" onClick={onClose}>
              <Icon name="x" size={14} />
            </button>
          </div>
        </div>
        <div className="detail-body">
          <div className="empty-state delayed-fade">
            <div className="empty-title">Message not in the loaded window</div>
            <div className="empty-body mono small">{messageId}</div>
            <div className="empty-body">
              <button className="btn btn-xs" onClick={() => onJumpTarget(messageId)}>
                Load around this message
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const media = msg.media
  const isEvent = msg.kind === 'reaction' || msg.kind === 'edit' || msg.kind === 'revoke'
  const link = `/s/${encodeURIComponent(source)}/chats/${encodeURIComponent(chatId)}?m=${encodeURIComponent(msg.id)}`

  return (
    <div className="detail-panel">
      <div className="detail-head">
        <div className="detail-title-row">
          <button className="icon-btn mobile-back" aria-label="Back to chat" onClick={onClose}>
            <Icon name="chevronLeft" size={18} />
          </button>
          <span className="badge badge-kind">
            <Icon name={kindIcon(msg.kind)} size={12} />
            {kindLabel(msg.kind)}
          </span>
          <span className="detail-title mono small" title={msg.id}>
            {msg.id}
          </span>
        </div>
        <div className="detail-head-actions">
          <button className="icon-btn detail-close" aria-label="Close message" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
          <button className="icon-btn" title="Copy message ID (⌘.)" aria-label="Copy message ID" onClick={() => app.copyId(msg.id, 'Message ID')}>
            <Icon name="copy" size={14} />
          </button>
          <button
            className="icon-btn"
            title="Copy link (⌘⇧,)"
            aria-label="Copy link to message"
            onClick={() => app.copyLink(link, 'Message link')}
          >
            <Icon name="link" size={14} />
          </button>
        </div>
      </div>
      <div className="detail-body">
        <dl className="props">
          <dt>Chat</dt>
          <dd dir="auto">
            <div>{chatName || msg.chat_name || msg.chat_id}</div>
            <div className="mono muted small">{msg.chat_id}</div>
          </dd>
          <dt>Sender</dt>
          <dd>
            <div className="detail-sender">
              <Avatar name={msg.sender_name || msg.sender_id} id={msg.sender_id} size={18} />
              <span dir="auto">{msg.from_me ? 'You' : msg.sender_name || msg.sender_id || 'Unknown sender'}</span>
              {msg.from_me && <span className="badge badge-soft">from me</span>}
            </div>
            <div className="mono muted small">{msg.sender_id || '—'}</div>
          </dd>
          <dt>Sent</dt>
          <dd>
            <div>{formatDateTime(msg.timestamp_s)}</div>
            <div className="muted small">
              {formatRelative(msg.timestamp_s, app.now)} · unix {formatUnix(msg.timestamp_s)}
            </div>
          </dd>
          <dt>Kind</dt>
          <dd>
            <code>{msg.kind || '(empty)'}</code>
          </dd>
          <dt>Target</dt>
          <dd>
            {msg.target_id ? (
              <button className="link-btn mono" onClick={() => onJumpTarget(msg.target_id)} title="Jump to target message">
                {msg.target_id} <Icon name="cornerDownLeft" size={12} />
              </button>
            ) : (
              <span className="muted">—</span>
            )}
          </dd>
          {media && (
            <>
              <dt>Media</dt>
              <dd>
                <div>
                  {media.file_name || '(no file name)'} <span className="muted">· {formatBytes(media.size)}</span>
                </div>
                <div className="mono muted small">
                  {media.mime} · {media.size} bytes
                </div>
                <div className="detail-media-actions">
                  <button className="btn btn-xs" onClick={() => downloadMedia(source, chatId, msg.id, media.file_name)}>
                    <Icon name="download" size={12} /> Download
                  </button>
                  {(isImageMime(media.mime) || isVideoMime(media.mime) || isAudioMime(media.mime)) && (
                    <button className="btn btn-xs" onClick={() => app.openLightbox(source, msg)}>
                      <Icon name="eye" size={12} /> Preview
                    </button>
                  )}
                </div>
              </dd>
            </>
          )}
        </dl>

        {media && isImageMime(media.mime) && (
          <button className="detail-media-thumb" onClick={() => app.openLightbox(source, msg)} aria-label="Open image">
            <img src={mediaUrl(source, chatId, msg.id)} alt={media.file_name || 'Image'} loading="lazy" />
          </button>
        )}
        {media && isVideoMime(media.mime) && (
          <video className="detail-media-video" src={mediaUrl(source, chatId, msg.id)} controls preload="metadata" />
        )}
        {media && isAudioMime(media.mime) && (
          <audio className="detail-media-audio" src={mediaUrl(source, chatId, msg.id)} controls preload="metadata" />
        )}

        <section className="detail-section">
          <h4>Text{msg.kind === 'edit' ? ' (edited text)' : ''}</h4>
          {msg.text ? (
            <div className="detail-text" dir="auto">
              <Linkified text={msg.text} />
            </div>
          ) : (
            <div className="muted small">No text.</div>
          )}
          {msg.text && (
            <button className="btn btn-xs" onClick={() => app.copyText(msg.text, 'Message text')}>
              <Icon name="copy" size={12} /> Copy text
            </button>
          )}
        </section>

        {isEvent && (
          <section className="detail-section">
            <h4>Event</h4>
            <p className="small muted">
              {msg.kind === 'reaction'
                ? `Reaction “${msg.text}” to another message.`
                : msg.kind === 'edit'
                  ? 'Edit of another message. The latest edit is shown in the thread.'
                  : 'Revoke (delete) of another message.'}
              {msg.target_id ? ' ' : ''}
              {msg.target_id && (
                <button className="link-btn" onClick={() => onJumpTarget(msg.target_id!)}>
                  Inspect target message
                </button>
              )}
            </p>
          </section>
        )}

        {(related.reactions.length > 0 || related.edits.length > 0 || related.revokes.length > 0) && (
          <section className="detail-section">
            <h4>Folded into this message</h4>
            {related.reactions.length > 0 && (
              <div className="related-list">
                <div className="related-title">Reactions ({related.reactions.length})</div>
                {related.reactions.map((r) => (
                  <button key={r.id} className="related-row" onClick={() => onInspect(r.id)}>
                    <span className="related-emoji">{r.text || '•'}</span>
                    <span className="related-main" dir="auto">
                      {r.from_me ? 'You' : r.sender_name || r.sender_id || 'Unknown'}
                      <span className="muted small"> · {formatTime(r.timestamp_s)}</span>
                    </span>
                    <Icon name="chevronRight" size={12} />
                  </button>
                ))}
              </div>
            )}
            {related.edits.length > 0 && (
              <div className="related-list">
                <div className="related-title">Edits ({related.edits.length})</div>
                {related.edits.map((e) => (
                  <button key={e.id} className="related-row" onClick={() => onInspect(e.id)}>
                    <span className="related-main">
                      <span dir="auto">{singleLine(e.text).slice(0, 60) || '(empty)'}</span>
                      <span className="muted small">
                        {' '}
                        · {e.from_me ? 'You' : e.sender_name || e.sender_id} · {formatTime(e.timestamp_s)}
                      </span>
                    </span>
                    <Icon name="chevronRight" size={12} />
                  </button>
                ))}
              </div>
            )}
            {related.revokes.length > 0 && (
              <div className="related-list">
                <div className="related-title">Revoked ({related.revokes.length})</div>
                {related.revokes.map((r) => (
                  <button key={r.id} className="related-row" onClick={() => onInspect(r.id)}>
                    <span className="related-main">
                      Deleted by {r.from_me ? 'You' : r.sender_name || r.sender_id || 'Unknown'}
                      <span className="muted small"> · {formatTime(r.timestamp_s)}</span>
                    </span>
                    <Icon name="chevronRight" size={12} />
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {related.target && (
          <section className="detail-section">
            <h4>Points at</h4>
            <button className="related-row" onClick={() => onJumpTarget(related.target!.id)}>
              <span className="related-main">
                <span className="badge badge-soft">{kindLabel(related.target.kind)}</span>{' '}
                <span dir="auto">{singleLine(related.target.text).slice(0, 80) || `[${kindLabel(related.target.kind)}]`}</span>
              </span>
              <Icon name="chevronRight" size={12} />
            </button>
          </section>
        )}

        <section className="detail-section">
          <h4>Raw bytes</h4>
          {detail ? (
            <HexDump rawBase64={detail.raw_base64} />
          ) : err ? (
            <div className="small">
              <span className="error-text">{err}</span>{' '}
              <button className="btn btn-xs" onClick={() => setTick((t) => t + 1)}>
                Retry
              </button>
            </div>
          ) : (
            <div className="muted small delayed-fade">Reading raw payload…</div>
          )}
        </section>
      </div>
    </div>
  )
}

export { bytesToBase64 }

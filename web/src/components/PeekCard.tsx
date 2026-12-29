import { Popover, PopoverContent } from '@ui-sdk/react/popover'
import { useApp } from '../context'
import { Avatar } from './Avatar'
import { Linkified } from './Linkified'
import { formatDateTime, formatRelative, formatBytes, kindLabel } from '../lib/format'
import { formatMoney } from '../lib/decimal'
import { formatDateString } from '../lib/format'
import { mediaUrl } from '../lib/api'
import { isImageMime } from '../lib/media'
import { Icon } from '../icons'

export function PeekCard() {
  const app = useApp()
  const peek = app.peek
  const anchor = peek ? app.findRowEl(peek.key) : null

  return (
    <Popover
      open={Boolean(peek)}
      onOpenChange={(next) => {
        if (!next) app.setPeek(null)
      }}
    >
      {peek && anchor && (
        <PopoverContent
          anchor={anchor}
          side="bottom"
          align="start"
          sideOffset={4}
          collisionPadding={12}
          className="peek-pop"
          initialFocus="none"
        >
          <div className="peek-card">
            <button className="icon-btn peek-close" aria-label="Close peek" onClick={() => app.setPeek(null)}>
              <Icon name="x" size={14} />
            </button>
            {peek.type === 'chat' && (
              <>
                <div className="peek-head">
                  <Avatar name={peek.chat.name || peek.chat.id} id={peek.chat.id} size={28} group={peek.chat.is_group} />
                  <div className="peek-title">
                    <strong dir="auto">{peek.chat.name || peek.chat.id}</strong>
                    <span>{peek.chat.is_group ? 'Group' : 'Direct chat'}</span>
                  </div>
                </div>
                {peek.chat.preview && (
                  <p className="peek-text" dir="auto">
                    {peek.chat.preview.from_me ? 'You: ' : peek.chat.preview.sender_name ? peek.chat.preview.sender_name + ': ' : ''}
                    {peek.chat.preview.text || `[${kindLabel(peek.chat.preview.kind)}]`}
                  </p>
                )}
                <dl className="peek-facts">
                  <dt>Messages</dt>
                  <dd>{peek.chat.message_count}</dd>
                  <dt>Last activity</dt>
                  <dd>{formatRelative(peek.chat.last_message_s, app.now)}</dd>
                  <dt>Chat ID</dt>
                  <dd className="mono">{peek.chat.id}</dd>
                </dl>
              </>
            )}
            {peek.type === 'contact' && (
              <>
                <div className="peek-head">
                  <Avatar name={peek.contact.name || peek.contact.push_name || peek.contact.id} id={peek.contact.id} size={28} />
                  <div className="peek-title">
                    <strong dir="auto">{peek.contact.name || peek.contact.push_name || 'Unknown contact'}</strong>
                    <span dir="auto">{peek.contact.push_name || 'No push name'}</span>
                  </div>
                </div>
                <dl className="peek-facts">
                  <dt>Address book</dt>
                  <dd dir="auto">{peek.contact.name || '—'}</dd>
                  <dt>Push name</dt>
                  <dd dir="auto">{peek.contact.push_name || '—'}</dd>
                  <dt>Contact ID</dt>
                  <dd className="mono">{peek.contact.id}</dd>
                </dl>
              </>
            )}
            {peek.type === 'txn' && (
              <>
                <div className="peek-head">
                  <div className="peek-title">
                    <strong dir="auto">{peek.txn.description || '(no description)'}</strong>
                    <span>
                      {formatDateString(peek.txn.date)} · {peek.txn.institution}
                    </span>
                  </div>
                  <span className={`peek-amount${peek.txn.amount.startsWith('-') ? ' neg' : ' pos'}`}>
                    {formatMoney(peek.txn.amount, peek.txn.currency)}
                  </span>
                </div>
                <dl className="peek-facts">
                  <dt>Category</dt>
                  <dd dir="auto">{peek.txn.category || 'Uncategorized'}</dd>
                  <dt>Status</dt>
                  <dd>{peek.txn.status}</dd>
                  <dt>Account</dt>
                  <dd className="mono">{peek.txn.account_id}</dd>
                  {peek.txn.memo && (
                    <>
                      <dt>Memo</dt>
                      <dd dir="auto">{peek.txn.memo}</dd>
                    </>
                  )}
                </dl>
              </>
            )}
            {peek.type === 'account' && (
              <>
                <div className="peek-head">
                  <div className="peek-title">
                    <strong>{peek.account.institution}</strong>
                    <span className="mono">{peek.account.id}</span>
                  </div>
                  {peek.account.balance && (
                    <span className="peek-amount">{formatMoney(peek.account.balance.amount, peek.account.balance.currency)}</span>
                  )}
                </div>
                <dl className="peek-facts">
                  <dt>Currency</dt>
                  <dd>{peek.account.currency}</dd>
                  <dt>Balance read</dt>
                  <dd>{peek.account.balance ? formatRelative(peek.account.balance.read_at_s, app.now) : '—'}</dd>
                  {peek.balances && (
                    <>
                      <dt>History points</dt>
                      <dd>{peek.balances.length}</dd>
                    </>
                  )}
                </dl>
              </>
            )}
            {peek.type === 'message' && (
              <>
                <div className="peek-head">
                  <Avatar
                    name={peek.message.sender_name || peek.message.sender_id}
                    id={peek.message.sender_id}
                    size={28}
                  />
                  <div className="peek-title">
                    <strong dir="auto">
                      {peek.message.from_me ? 'You' : peek.message.sender_name || peek.message.sender_id || 'Unknown sender'}
                    </strong>
                    <span>
                      {peek.chatName || peek.message.chat_name || peek.message.chat_id} · {formatDateTime(peek.message.timestamp_s)}
                    </span>
                  </div>
                  <span className="badge">{kindLabel(peek.message.kind)}</span>
                </div>
                {peek.message.media && isImageMime(peek.message.media.mime) && (
                  <img
                    className="peek-image"
                    src={mediaUrl(peek.source, peek.message.chat_id, peek.message.id)}
                    alt={peek.message.media.file_name || 'Image'}
                    loading="lazy"
                  />
                )}
                {peek.message.text && (
                  <p className="peek-text clamp-6" dir="auto">
                    <Linkified text={peek.message.text} />
                  </p>
                )}
                {peek.message.media && (
                  <div className="peek-media-meta">
                    <Icon name="paperclip" size={12} /> {peek.message.media.file_name || peek.message.media.mime} ·{' '}
                    {formatBytes(peek.message.media.size)}
                  </div>
                )}
                <dl className="peek-facts">
                  <dt>Message ID</dt>
                  <dd className="mono">{peek.message.id}</dd>
                  {peek.message.target_id && (
                    <>
                      <dt>Target</dt>
                      <dd className="mono">{peek.message.target_id}</dd>
                    </>
                  )}
                </dl>
              </>
            )}
            <div className="peek-foot">
              <span>
                <span className="kbd">Space</span> close peek
              </span>
              <span>
                <span className="kbd">↵</span> open
              </span>
            </div>
          </div>
        </PopoverContent>
      )}
    </Popover>
  )
}

import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { useApp } from '../context'
import { mediaUrl } from '../lib/api'
import { formatBytes, formatDateTime, kindLabel } from '../lib/format'
import { downloadMedia, isAudioMime, isImageMime, isVideoMime, mimeLabel } from '../lib/media'
import { Icon } from '../icons'

export function Lightbox() {
  const app = useApp()
  const lb = app.lightbox
  const msg = lb?.message
  const media = msg?.media

  return (
    <Dialog
      open={Boolean(lb)}
      onOpenChange={(next) => {
        if (!next) app.closeLightbox()
      }}
    >
      <DialogBackdrop className="dialog-backdrop lb-backdrop" />
      <DialogContent className="lb-dialog" initialFocus="content">
        <DialogTitle className="sr-only">Media preview</DialogTitle>
        {lb && msg && media && (
          <div className="lb">
            <div className="lb-stage">
              {isImageMime(media.mime) && (
                <img src={mediaUrl(lb.source, msg.chat_id, msg.id)} alt={media.file_name || 'Image'} />
              )}
              {isVideoMime(media.mime) && (
                <video src={mediaUrl(lb.source, msg.chat_id, msg.id)} controls autoPlay playsInline />
              )}
              {isAudioMime(media.mime) && (
                <div className="lb-audio">
                  <Icon name="mic" size={40} />
                  <audio src={mediaUrl(lb.source, msg.chat_id, msg.id)} controls />
                </div>
              )}
              {!isImageMime(media.mime) && !isVideoMime(media.mime) && !isAudioMime(media.mime) && (
                <div className="lb-file">
                  <Icon name="fileText" size={48} />
                  <span>{media.file_name || 'File'}</span>
                </div>
              )}
            </div>
            <div className="lb-side">
              <div className="lb-head">
                <div className="lb-title">
                  <strong dir="auto">{media.file_name || kindLabel(msg.kind)}</strong>
                  <span>{kindLabel(msg.kind)}</span>
                </div>
                <button className="icon-btn" aria-label="Close media preview" onClick={() => app.closeLightbox()}>
                  <Icon name="x" size={15} />
                </button>
              </div>
              {msg.text && (
                <p className="lb-caption" dir="auto">
                  {msg.text}
                </p>
              )}
              <dl className="peek-facts">
                <dt>MIME</dt>
                <dd>{mimeLabel(media.mime)}</dd>
                <dt>File name</dt>
                <dd dir="auto">{media.file_name || '—'}</dd>
                <dt>Size</dt>
                <dd>
                  {formatBytes(media.size)} ({media.size} bytes)
                </dd>
                <dt>Chat</dt>
                <dd dir="auto">{msg.chat_name || msg.chat_id}</dd>
                <dt>Sender</dt>
                <dd dir="auto">{msg.from_me ? 'You' : msg.sender_name || msg.sender_id}</dd>
                <dt>Sent</dt>
                <dd>{formatDateTime(msg.timestamp_s)}</dd>
                <dt>Message ID</dt>
                <dd className="mono">{msg.id}</dd>
              </dl>
              <div className="lb-actions">
                <button
                  className="btn btn-primary"
                  onClick={() => downloadMedia(lb.source, msg.chat_id, msg.id, media.file_name)}
                >
                  <Icon name="download" size={14} /> Download
                </button>
                <button
                  className="btn"
                  onClick={() => {
                    app.copyLink(
                      `/s/${encodeURIComponent(lb.source)}/chats/${encodeURIComponent(msg.chat_id)}?m=${encodeURIComponent(msg.id)}`,
                      'Message link'
                    )
                  }}
                >
                  <Icon name="link" size={14} /> Copy link
                </button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

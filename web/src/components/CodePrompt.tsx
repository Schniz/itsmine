import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Icon } from '../icons'
import { useIsPhone, useNow } from '../lib/hooks'
import {
  formatCountdown,
  isValidCode,
  needsCodeSources,
  normalizeCodeInput,
  secondsLeft,
} from '../lib/syncControl'
import { submitOneTimeCode, useSyncMonitor } from '../lib/syncMonitor'
import type { SyncStatus } from '../lib/types'

function isEditable(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable) return true
  const tag = el.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

function insidePopup(el: Element | null): boolean {
  if (!(el instanceof Element)) return false
  return Boolean(
    el.closest('[data-slot="dialog-content"]') ||
      el.closest('[data-slot="menu-content"]') ||
      el.closest('[data-slot="popover-content"]') ||
      el.closest('[data-slot="command"]')
  )
}

function CodePromptCard({ status }: { status: SyncStatus }) {
  const isPhone = useIsPhone()
  const now = useNow(1000)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const autofocused = useRef(false)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  // Focus the field only when the prompt first appears, on desktop, and only when the user is not
  // already typing somewhere else or inside an open popup.
  useEffect(() => {
    if (isPhone || autofocused.current) return
    const active = document.activeElement
    if (isEditable(active) || insidePopup(active)) return
    autofocused.current = true
    inputRef.current?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPhone])

  // A new deadline means a new wait: clear the typed code and the local "sent" state.
  useEffect(() => {
    setCode('')
    setSubmitted(false)
  }, [status.code_deadline])

  // A new server message replaces any local submit error.
  useEffect(() => {
    setError(null)
  }, [status.message, status.code_deadline])

  const left = secondsLeft(status.code_deadline, now)
  const expired = left !== null && left <= 0
  const canSubmit = !submitting && !submitted && isValidCode(code)

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    try {
      await submitOneTimeCode(status.source, code)
      setCode('')
      setSubmitted(true)
    } catch (err) {
      setError((err as Error)?.message || 'Could not send the code')
      setCode('')
      const active = document.activeElement
      if (!isEditable(active) || active === inputRef.current) {
        inputRef.current?.focus({ preventScroll: true })
      }
    } finally {
      setSubmitting(false)
    }
  }

  // Keep global single-key shortcuts away from the code field.
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation()
  }

  return (
    <section className="code-prompt" aria-label={`One-time code needed for ${status.source}`}>
      <div className="code-prompt-row">
        <span className="code-prompt-icon" aria-hidden="true">
          <Icon name="key" size={15} />
        </span>
        <div className="code-prompt-main">
          <div className="code-prompt-title">
            <span className="code-prompt-source">{status.source}</span>
            <span className="code-prompt-need">needs a one-time code</span>
            {left !== null && (
              <span className={`code-prompt-timer${expired ? ' expired' : ''}`}>
                <Icon name="clock" size={11} />
                {expired ? 'Code expired' : `${formatCountdown(left)} left`}
              </span>
            )}
          </div>
          {status.message && status.message !== error && (
            <div className="code-prompt-message">{status.message}</div>
          )}
          {submitted ? (
            <div className="code-prompt-sent">Code sent. Waiting for {status.source}…</div>
          ) : (
            <form className="code-prompt-form" onSubmit={onSubmit}>
              <input
                ref={inputRef}
                className="code-prompt-input"
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="one-time-code"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="send"
                maxLength={8}
                placeholder="4–8 digits"
                aria-label={`One-time code for ${status.source}`}
                value={code}
                onChange={(e) => {
                  setCode(normalizeCodeInput(e.target.value))
                  if (error) setError(null)
                }}
                onKeyDown={onKeyDown}
              />
              <button type="submit" className="btn btn-sm btn-primary" disabled={!canSubmit}>
                {submitting ? 'Sending…' : 'Send code'}
              </button>
            </form>
          )}
          {error && (
            <div className="code-prompt-error error-text" role="alert">
              {error}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

export function CodePrompt() {
  const monitor = useSyncMonitor()
  if (!monitor.supported) return null
  const waiting = needsCodeSources(monitor.statuses)
  if (!waiting.length) return null
  return (
    <div className="code-prompt-region">
      {waiting.map((s) => (
        <CodePromptCard key={s.source} status={s} />
      ))}
    </div>
  )
}

import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { Dialog, DialogBackdrop, DialogContent, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog'
import { Input } from '@ui-sdk/react/input'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react'
import { useApp } from '../context'
import { EmptyState } from '../components/Empty'
import { Icon } from '../icons'
import { ApiHttpError, createMcpToken, fetchMcpSettings, revokeMcpToken, setMcpRequireToken } from '../lib/api'
import { formatDateTime, formatRelative } from '../lib/format'
import { useStoreSelector } from '../lib/store'
import type { McpSettings, McpToken, McpTokenCreated, Source } from '../lib/types'

const NAME_MAX_BYTES = 100

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiHttpError) return err.message || fallback
  if (err instanceof Error && err.message) return err.message
  return fallback
}

function clientConfigSnippet(endpoint: string, secret: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        itsmine: {
          type: 'http',
          url: endpoint,
          headers: {
            Authorization: `Bearer ${secret}`,
          },
        },
      },
    },
    null,
    2
  )
}

/** Form and one-time secret for a new token. The secret lives only in this component's state. */
function CreateTokenBody({
  endpoint,
  sources,
  sourcesLoaded,
  onClose,
  onCreated,
  onSecretShown,
  copyText,
}: {
  endpoint: string
  sources: Source[]
  sourcesLoaded: boolean
  onClose: () => void
  onCreated: (created: McpTokenCreated) => void
  onSecretShown: () => void
  copyText: (text: string, label: string) => void
}) {
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [creating, setCreating] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [created, setCreated] = useState<McpTokenCreated | null>(null)
  const doneRef = useRef<HTMLButtonElement | null>(null)

  const availableNames = useMemo(() => new Set(sources.map((s) => s.name)), [sources])
  const selectedSources = useMemo(() => selected.filter((n) => availableNames.has(n)), [selected, availableNames])
  const allSelected = sources.length > 0 && sources.every((s) => selected.includes(s.name))

  useEffect(() => {
    if (created) doneRef.current?.focus()
  }, [created])

  const toggleSource = (sourceName: string) => {
    setSelected((prev) => (prev.includes(sourceName) ? prev.filter((n) => n !== sourceName) : [...prev, sourceName]))
  }

  const toggleAll = () => {
    setSelected(allSelected ? [] : sources.map((s) => s.name))
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (creating) return
    const trimmed = name.trim()
    setFormError(null)
    if (!trimmed) {
      setFormError('Enter a token name.')
      return
    }
    if (new TextEncoder().encode(trimmed).length > NAME_MAX_BYTES) {
      setFormError(`Name must be at most ${NAME_MAX_BYTES} bytes.`)
      return
    }
    if (selectedSources.length === 0) {
      setFormError('Select at least one source.')
      return
    }
    setCreating(true)
    try {
      const res = await createMcpToken(trimmed, selectedSources)
      setCreated(res)
      onSecretShown()
      onCreated(res)
    } catch (err) {
      setFormError(errorMessage(err, 'Could not create token'))
    } finally {
      setCreating(false)
    }
  }

  if (created) {
    const snippet = clientConfigSnippet(endpoint, created.secret)
    return (
      <>
        <div className="mcp-dialog-head">
          <div className="mcp-dialog-heading">
            <DialogTitle className="mcp-dialog-title">Token created</DialogTitle>
            <DialogDescription className="mcp-dialog-desc">
              Copy “{created.token.name}” now. The secret is shown once.
            </DialogDescription>
          </div>
        </div>
        <div className="mcp-secret-warning" role="note">
          <Icon name="alert" size={14} />
          <span>
            Store this secret somewhere safe. If you lose it, revoke the token and create a new one.
          </span>
        </div>
        <div className="mcp-field">
          <div className="mcp-field-head">
            <span className="filter-label">Secret</span>
            <button className="link-btn" onClick={() => copyText(created.secret, 'Token secret')}>
              <Icon name="copy" size={12} />
              Copy secret
            </button>
          </div>
          <code className="mcp-secret-code" aria-label="Token secret">
            {created.secret}
          </code>
        </div>
        <div className="mcp-field">
          <div className="mcp-field-head">
            <span className="filter-label">Client config</span>
            <button className="link-btn" onClick={() => copyText(snippet, 'Client config')}>
              <Icon name="copy" size={12} />
              Copy config
            </button>
          </div>
          <pre className="mcp-snippet" aria-label="Client config snippet">
            {snippet}
          </pre>
        </div>
        <div className="mcp-dialog-actions">
          <button ref={doneRef} className="btn btn-sm btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </>
    )
  }

  return (
    <>
      <div className="mcp-dialog-head">
        <div className="mcp-dialog-heading">
          <DialogTitle className="mcp-dialog-title">New token</DialogTitle>
          <DialogDescription className="mcp-dialog-desc">
            Name the token and choose the sources it can read.
          </DialogDescription>
        </div>
        <button className="icon-btn" aria-label="Close" onClick={onClose}>
          <Icon name="x" size={15} />
        </button>
      </div>
      <form className="mcp-form" onSubmit={(e) => void onSubmit(e)} noValidate>
        <div className="mcp-field">
          <label className="filter-label" htmlFor="mcp-token-name">
            Name
          </label>
          <Input
            id="mcp-token-name"
            type="text"
            placeholder="e.g. claude"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={NAME_MAX_BYTES}
            autoComplete="off"
            spellCheck={false}
            disabled={creating}
          />
        </div>
        <fieldset className="mcp-sources">
          <legend className="sr-only">Sources</legend>
          <div className="mcp-sources-head">
            <span className="filter-label" aria-hidden="true">
              Sources
            </span>
            {sources.length > 0 && (
              <button type="button" className="link-btn" onClick={toggleAll} disabled={creating}>
                {allSelected ? 'Clear all' : 'Select all'}
              </button>
            )}
          </div>
          {sources.length === 0 ? (
            <div className="mcp-source-empty">
              {sourcesLoaded ? 'No sources are configured. Add a connector first.' : 'Loading sources…'}
            </div>
          ) : (
            <div className="mcp-source-list">
              {sources.map((source) => {
                const checked = selected.includes(source.name)
                return (
                  <label key={source.name} className={`mcp-source-row${checked ? ' checked' : ''}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSource(source.name)}
                      disabled={creating}
                    />
                    <span className="mcp-source-name" dir="auto">
                      {source.name}
                    </span>
                    <span className="badge badge-tiny badge-kind">{source.kind}</span>
                  </label>
                )
              })}
            </div>
          )}
        </fieldset>
        <p className="settings-hint">
          Name up to {NAME_MAX_BYTES} bytes. A token sees only its selected sources; new sources are not added
          automatically.
        </p>
        {formError && (
          <div className="error-text small" role="alert">
            {formError}
          </div>
        )}
        <div className="mcp-dialog-actions">
          <button type="button" className="btn btn-sm" onClick={onClose} disabled={creating}>
            Cancel
          </button>
          <button type="submit" className="btn btn-sm btn-primary" disabled={creating || sources.length === 0}>
            {creating ? 'Creating…' : 'Create token'}
          </button>
        </div>
      </form>
    </>
  )
}

function CreateTokenDialog({
  open,
  onClose,
  endpoint,
  sources,
  sourcesLoaded,
  onCreated,
  copyText,
  finalFocusRef,
}: {
  open: boolean
  onClose: () => void
  endpoint: string
  sources: Source[]
  sourcesLoaded: boolean
  onCreated: (created: McpTokenCreated) => void
  copyText: (text: string, label: string) => void
  finalFocusRef: RefObject<HTMLButtonElement | null>
}) {
  const [secretShown, setSecretShown] = useState(false)

  useEffect(() => {
    if (!open) setSecretShown(false)
  }, [open])

  return (
    <Dialog
      open={open}
      dismissible={!secretShown}
      closeOnOutsidePress={!secretShown}
      onOpenChange={(next) => {
        if (next) return
        if (secretShown) return
        onClose()
      }}
    >
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent
        className="mcp-dialog"
        initialFocus="#mcp-token-name"
        finalFocus={() => finalFocusRef.current}
      >
        {open && (
          <CreateTokenBody
            endpoint={endpoint}
            sources={sources}
            sourcesLoaded={sourcesLoaded}
            onClose={onClose}
            onCreated={onCreated}
            onSecretShown={() => setSecretShown(true)}
            copyText={copyText}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

export function McpSettingsView() {
  const app = useApp()
  const sources = useStoreSelector((s) => s.sources)
  const sourcesLoaded = useStoreSelector((s) => s.sourcesLoaded)

  const [settings, setSettings] = useState<McpSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const [toggling, setToggling] = useState(false)
  const [toggleError, setToggleError] = useState<string | null>(null)

  const [createOpen, setCreateOpen] = useState(false)
  const newTokenRef = useRef<HTMLButtonElement | null>(null)

  const [revokeTarget, setRevokeTarget] = useState<McpToken | null>(null)
  const [revoking, setRevoking] = useState(false)
  const [revokeError, setRevokeError] = useState<string | null>(null)

  const endpoint = typeof window !== 'undefined' ? `${window.location.origin}/mcp` : '/mcp'

  useEffect(() => {
    const ac = new AbortController()
    let active = true
    setLoading(true)
    setLoadError(null)
    fetchMcpSettings(ac.signal).then(
      (next) => {
        if (!active) return
        setSettings(next)
        setLoading(false)
      },
      (err: unknown) => {
        if (!active || (err as Error)?.name === 'AbortError') return
        setLoadError(errorMessage(err, 'Cannot reach itsmine'))
        setLoading(false)
      }
    )
    return () => {
      active = false
      ac.abort()
    }
  }, [reloadKey])

  const retry = useCallback(() => setReloadKey((k) => k + 1), [])

  const onToggleRequireToken = async () => {
    if (!settings || toggling) return
    const next = !settings.require_token
    setToggleError(null)
    setToggling(true)
    try {
      const updated = await setMcpRequireToken(next)
      setSettings(updated)
    } catch (err) {
      setToggleError(errorMessage(err, 'Could not update setting'))
    } finally {
      setToggling(false)
    }
  }

  const onTokenCreated = useCallback((res: McpTokenCreated) => {
    setSettings((prev) =>
      prev ? { ...prev, tokens: [res.token, ...prev.tokens.filter((t) => t.id !== res.token.id)] } : prev
    )
  }, [])

  const closeRevoke = () => {
    if (revoking) return
    setRevokeTarget(null)
    setRevokeError(null)
  }

  const confirmRevoke = async () => {
    if (!revokeTarget || revoking) return
    setRevoking(true)
    setRevokeError(null)
    try {
      const next = await revokeMcpToken(revokeTarget.id)
      setSettings(next)
      setRevokeTarget(null)
    } catch (err) {
      setRevokeError(errorMessage(err, 'Could not revoke token'))
    } finally {
      setRevoking(false)
    }
  }

  return (
    <div className="view mcp-view">
      <div className="settings-scroll">
        <div className="settings-page">
          <header className="settings-head">
            <h1>MCP settings</h1>
            <p className="settings-lead">Connect AI clients to itsmine over the Model Context Protocol.</p>
            <p className="settings-note">
              <Icon name="info" size={13} />
              <span>
                The web UI and its API require a passkey session and are not protected by MCP tokens. Tokens guard only <code>/mcp</code>.
              </span>
            </p>
          </header>

          {loadError && settings && (
            <div className="settings-inline-error" role="alert">
              <Icon name="alert" size={14} />
              <span>{loadError}</span>
              <button className="link-btn" onClick={retry}>
                Retry
              </button>
            </div>
          )}

          {loading && !settings ? (
            <div className="settings-state">
              <EmptyState icon="plug" title="Loading MCP settings" delayed>
                Reading token settings…
              </EmptyState>
            </div>
          ) : !settings ? (
            <div className="settings-state">
              <EmptyState icon="alert" title="Could not load MCP settings">
                <div>{loadError ?? 'Cannot reach itsmine'}</div>
                <button className="btn btn-sm settings-retry" onClick={retry}>
                  Retry
                </button>
              </EmptyState>
            </div>
          ) : (
            <>
              <section className="settings-section" aria-labelledby="mcp-access-heading">
                <div className="settings-section-head">
                  <div className="settings-section-title">
                    <h2 id="mcp-access-heading">Access</h2>
                    <p>Endpoint and authentication for MCP clients.</p>
                  </div>
                </div>
                <div className="settings-group">
                  <div className="settings-row settings-row-block">
                    <div className="settings-row-text">
                      <div className="settings-row-title">Endpoint</div>
                      <div className="settings-row-desc">
                        Send MCP requests here with an <code>Authorization: Bearer</code> header.
                      </div>
                    </div>
                    <div className="settings-endpoint">
                      <code className="mcp-endpoint" title={endpoint}>
                        {endpoint}
                      </code>
                      <button
                        className="btn btn-sm settings-copy-btn"
                        onClick={() => app.copyText(endpoint, 'Endpoint URL')}
                      >
                        <Icon name="copy" size={13} />
                        Copy
                      </button>
                    </div>
                  </div>
                  <div className="settings-row">
                    <div className="settings-row-text">
                      <div className="settings-row-title" id="mcp-require-label">
                        Require token
                      </div>
                      <div className="settings-row-desc">
                        {settings.require_token
                          ? 'Clients must send a valid bearer token to /mcp.'
                          : 'Requests to /mcp work without a token; a sent token is still checked.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={settings.require_token}
                      aria-labelledby="mcp-require-label"
                      className={`switch${settings.require_token ? ' on' : ''}`}
                      disabled={toggling}
                      onClick={() => void onToggleRequireToken()}
                    >
                      <span className="switch-thumb" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {toggleError && (
                  <div className="error-text small settings-error" role="alert">
                    {toggleError}
                  </div>
                )}
              </section>

              <section className="settings-section" aria-labelledby="mcp-tokens-heading">
                <div className="settings-section-head">
                  <div className="settings-section-title">
                    <h2 id="mcp-tokens-heading">
                      Tokens
                      {settings.tokens.length > 0 && (
                        <span className="settings-count">{settings.tokens.length}</span>
                      )}
                    </h2>
                    <p>Scoped bearer tokens. Each token sees only its selected sources.</p>
                  </div>
                  <button
                    ref={newTokenRef}
                    className="btn btn-sm btn-primary"
                    onClick={() => setCreateOpen(true)}
                  >
                    <Icon name="plus" size={13} />
                    New token
                  </button>
                </div>
                <div className="settings-group token-list" role="list" aria-label="Tokens">
                  {settings.tokens.length === 0 ? (
                    <div className="token-empty">
                      <Icon name="key" size={16} />
                      <div className="token-empty-text">
                        <div className="token-empty-title">No tokens</div>
                        <div className="token-empty-desc">
                          Create a token to connect an MCP client to selected sources.
                        </div>
                      </div>
                    </div>
                  ) : (
                    settings.tokens.map((token) => (
                      <div key={token.id} className="token-row" role="listitem">
                        <div className="token-main">
                          <div className="token-name" dir="auto">
                            {token.name}
                          </div>
                          <div className="token-meta">
                            <span className="token-sources">
                              {token.sources.map((source) => (
                                <span key={source} className="token-source" dir="auto">
                                  {source}
                                </span>
                              ))}
                            </span>
                            <span className="token-created" title={formatDateTime(token.created_s)}>
                              {formatRelative(token.created_s, app.now)}
                            </span>
                          </div>
                        </div>
                        <button
                          className="icon-btn token-revoke"
                          aria-label={`Revoke ${token.name}`}
                          title="Revoke token"
                          onClick={() => {
                            setRevokeError(null)
                            setRevokeTarget(token)
                          }}
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </>
          )}
        </div>
      </div>

      <CreateTokenDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        endpoint={endpoint}
        sources={sources}
        sourcesLoaded={sourcesLoaded}
        onCreated={onTokenCreated}
        copyText={app.copyText}
        finalFocusRef={newTokenRef}
      />

      <AlertDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(next) => {
          if (!next) closeRevoke()
        }}
        dismissible={!revoking}
      >
        <AlertDialogBackdrop className="dialog-backdrop" />
        <AlertDialogContent className="mcp-confirm-dialog">
          {revokeTarget && (
            <>
              <AlertDialogTitle className="mcp-dialog-title">Revoke “{revokeTarget.name}”?</AlertDialogTitle>
              <AlertDialogDescription className="mcp-dialog-desc">
                Clients using this token will get 401. This cannot be undone.
              </AlertDialogDescription>
              {revokeError && (
                <div className="error-text small" role="alert">
                  {revokeError}
                </div>
              )}
              <div className="mcp-dialog-actions">
                <button className="btn btn-sm" disabled={revoking} onClick={closeRevoke}>
                  Cancel
                </button>
                <button className="btn btn-sm btn-danger" disabled={revoking} onClick={() => void confirmRevoke()}>
                  {revoking ? 'Revoking…' : 'Revoke token'}
                </button>
              </div>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

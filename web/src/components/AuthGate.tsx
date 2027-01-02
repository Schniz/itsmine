import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import {
  AuthFlowError,
  checkAuth,
  getAuthState,
  isWebAuthnAvailable,
  registerPasskey,
  signInWithPasskey,
  subscribeAuth,
  type AuthState,
} from '../lib/auth'
import { classifyHost, localhostUrl } from '../lib/authSupport'
import { Icon } from '../icons'
import App from '../App'

const THEME_KEY = 'itsmine.theme'

function useAuthState(): AuthState {
  return useSyncExternalStore(subscribeAuth, getAuthState, getAuthState)
}

/** Keep the stored itsmine.theme on the auth screens (the app owns it once mounted). */
function useStoredTheme() {
  useEffect(() => {
    const apply = () => {
      let pref = 'dark'
      try {
        pref = localStorage.getItem(THEME_KEY) || 'dark'
      } catch {
        /* ignore */
      }
      const theme =
        pref === 'system'
          ? window.matchMedia('(prefers-color-scheme: light)').matches
            ? 'light'
            : 'dark'
          : pref === 'light'
            ? 'light'
            : 'dark'
      document.documentElement.setAttribute('data-theme', theme)
    }
    apply()
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [])
}

type HostInfo =
  | { kind: 'ok' }
  | { kind: 'alias'; url: string }
  | { kind: 'blocked'; title: string; body: string }

function hostInfo(): HostInfo {
  if (typeof window === 'undefined') return { kind: 'ok' }
  const kind = classifyHost(window.location.protocol, window.location.hostname)
  if (kind === 'loopback-ip') {
    const url = localhostUrl(window.location.href)
    if (url) {
      return {
        kind: 'alias',
        url,
      }
    }
    return { kind: 'blocked', title: 'Open itsmine on localhost', body: 'Passkeys need a hostname, not an IP address.' }
  }
  if (kind === 'ip') {
    return {
      kind: 'blocked',
      title: 'Passkeys need a hostname',
      body: 'Passkeys do not work on an IP address. Open itsmine on a hostname over HTTPS, or on localhost for local use.',
    }
  }
  if (kind === 'insecure' || window.isSecureContext === false) {
    return {
      kind: 'blocked',
      title: 'Passkeys need HTTPS',
      body: 'This page is not in a secure context. Open itsmine over HTTPS on a hostname, or use localhost for local development.',
    }
  }
  return { kind: 'ok' }
}

function errorMessage(err: unknown): string {
  if (err instanceof AuthFlowError) return err.message
  const message = (err as Error | null)?.message
  return message || 'Something went wrong. Try again.'
}

export default function AuthGate() {
  const auth = useAuthState()

  useEffect(() => {
    void checkAuth()
  }, [])

  if (auth.phase === 'authenticated') return <App />
  return <AuthScreen auth={auth} />
}

function AuthScreen({ auth }: { auth: Exclude<AuthState, { phase: 'authenticated' }> }) {
  useStoredTheme()
  const [busy, setBusy] = useState<null | 'register' | 'signin'>(null)
  const [error, setError] = useState<string | null>(null)
  const actionRef = useRef<HTMLElement | null>(null)
  const setAction = (el: HTMLElement | null) => {
    actionRef.current = el
  }
  const [host] = useState<HostInfo>(() => hostInfo())
  const [webauthn] = useState<boolean>(() => isWebAuthnAvailable())
  const phase = auth.phase

  // Move focus to the primary action so Enter works without tabbing.
  useEffect(() => {
    if (busy !== null) return
    if (phase === 'checking') return
    const el = actionRef.current
    if (el) el.focus()
  }, [phase, busy, host.kind, webauthn])

  const blocked = host.kind !== 'ok' || (phase !== 'checking' && phase !== 'unreachable' && !webauthn)

  async function submitRegister(e: FormEvent) {
    e.preventDefault()
    if (busy || blocked) return
    setError(null)
    setBusy('register')
    try {
      await registerPasskey()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  async function submitSignIn(e: FormEvent) {
    e.preventDefault()
    if (busy || blocked) return
    setError(null)
    setBusy('signin')
    try {
      await signInWithPasskey()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const mark = (
    <span className="auth-mark" aria-hidden="true">
      im
    </span>
  )

  if (phase === 'checking') {
    return (
      <div className="auth-screen">
        <div className="auth-card auth-card-quiet" aria-busy="true" aria-live="polite">
          {mark}
          <h1 className="auth-title">Checking your session</h1>
          <p className="auth-subtitle">One moment.</p>
          <div className="auth-loading-bar" aria-hidden="true" />
        </div>
      </div>
    )
  }

  if (phase === 'unreachable') {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          {mark}
          <h1 className="auth-title">Cannot reach itsmine</h1>
          <p className="auth-subtitle">{auth.message || 'The server is not responding.'}</p>
          <div className="auth-error" role="alert">
            <Icon name="alert" size={14} />
            <span>Check that the itsmine server is running, then try again.</span>
          </div>
          <form className="auth-form" onSubmit={(e) => { e.preventDefault(); void checkAuth() }}>
            <button ref={setAction} type="submit" className="auth-primary">
              <Icon name="refresh" size={15} />
              Retry
            </button>
          </form>
        </div>
      </div>
    )
  }

  if (phase === 'corrupt') {
    return (
      <div className="auth-screen">
        <div className="auth-card" role="alert">
          {mark}
          <h1 className="auth-title">Passkey state is unreadable</h1>
          <p className="auth-subtitle">
            The server cannot read its passkey state file, so sign-in and registration are disabled.
          </p>
          <div className="auth-note">
            <div className="auth-note-head">
              <Icon name="alert" size={14} />
              <span>Recover on the server</span>
            </div>
            <p className="auth-note-body">
              Delete the <code>auth_file</code> named in the startup warning, then restart itsmine to
              create a new passkey. Your archives are not affected.
            </p>
          </div>
        </div>
      </div>
    )
  }

  const isRegister = phase === 'register'
  const title = isRegister ? 'Create a passkey' : 'Sign in'
  const subtitle = isRegister
    ? 'Use a passkey on this device or a password manager. Your face, fingerprint or device PIN protects it.'
    : 'Use your passkey to unlock this itsmine archive.'

  return (
    <div className="auth-screen">
      <div className="auth-card">
        {mark}
        <h1 className="auth-title">{title}</h1>
        <p className="auth-subtitle">{subtitle}</p>

        {error && (
          <div className="auth-error" role="alert">
            <Icon name="alert" size={14} />
            <span>{error}</span>
          </div>
        )}

        {host.kind === 'alias' && (
          <div className="auth-note">
            <div className="auth-note-head">
              <Icon name="key" size={14} />
              <span>Passkeys need a hostname, not an IP address.</span>
            </div>
            <a ref={setAction} className="auth-primary" href={host.url}>
              <Icon name="key" size={15} />
              Open on localhost
            </a>
            <span className="auth-note-hint">Same archive, same server. Use localhost instead.</span>
          </div>
        )}

        {host.kind === 'blocked' && (
          <div className="auth-note">
            <div className="auth-note-head">
              <Icon name="alert" size={14} />
              <span>{host.title}</span>
            </div>
            <p className="auth-note-body">{host.body}</p>
          </div>
        )}

        {host.kind === 'ok' && !webauthn && (
          <div className="auth-error" role="alert">
            <Icon name="alert" size={14} />
            <span>This browser does not support passkeys (WebAuthn). Open itsmine in a current browser.</span>
          </div>
        )}

        {host.kind === 'ok' && webauthn && (
          <form className="auth-form" onSubmit={(e) => void (isRegister ? submitRegister(e) : submitSignIn(e))}>
            <button
              ref={setAction}
              type="submit"
              className="auth-primary"
              disabled={busy !== null}
              aria-busy={busy !== null}
              aria-label={busy === 'register' ? 'Waiting for passkey' : busy === 'signin' ? 'Waiting for passkey' : undefined}
            >
              {busy ? (
                <>
                  <span className="auth-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </span>
                  {busy === 'register' ? 'Creating passkey…' : 'Waiting for passkey…'}
                </>
              ) : (
                <>
                  <Icon name="key" size={15} />
                  {isRegister ? 'Create a passkey' : 'Sign in with a passkey'}
                </>
              )}
            </button>
          </form>
        )}

        <p className="auth-footnote">
          Passkeys never leave your device. Only a public key is stored on the server.
        </p>
      </div>
    </div>
  )
}

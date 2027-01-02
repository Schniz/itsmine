// Passkey (WebAuthn) auth state: status check, register, sign-in, sign-out and 401 handling.
import { ApiHttpError, apiGet, apiPost, setUnauthorizedHandler } from './api'
import { b64urlDecode, b64urlEncode, toArrayBuffer } from './authSupport'
import { clearDetailCaches } from './detailCache'
import { idbClearAll } from './idb'
import { resetStore } from './store'
import { resetSyncMonitor } from './syncMonitor'

export type AuthStatus = {
  registered: boolean
  authenticated: boolean
  corrupt: boolean
}

export type AuthState =
  | { phase: 'checking' }
  | { phase: 'unreachable'; message: string }
  | { phase: 'register' }
  | { phase: 'signin' }
  | { phase: 'corrupt' }
  | { phase: 'authenticated' }

export type AuthFlowErrorCode =
  | 'cancelled'
  | 'unsupported'
  | 'insecure'
  | 'security'
  | 'invalid_state'
  | 'already_registered'
  | 'not_registered'
  | 'verification_failed'
  | 'network'
  | 'failed'

export class AuthFlowError extends Error {
  code: AuthFlowErrorCode
  constructor(code: AuthFlowErrorCode, message: string) {
    super(message)
    this.name = 'AuthFlowError'
    this.code = code
  }
}

export type RegisterOptions = {
  challenge: string
  rp_id: string
  rp_name: string
  user_id: string
  user_name: string
  algorithms: number[]
}

export type LoginOptions = {
  challenge: string
  rp_id: string
  allow_credentials: string[]
}

let state: AuthState = { phase: 'checking' }
const listeners = new Set<() => void>()

function setState(next: AuthState) {
  state = next
  for (const l of listeners) l()
}

export function getAuthState(): AuthState {
  return state
}

export function subscribeAuth(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

export function isWebAuthnAvailable(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof window.PublicKeyCredential === 'function' &&
    typeof navigator.credentials?.create === 'function' &&
    typeof navigator.credentials?.get === 'function'
  )
}

/** Clear all cached private data and stop every background worker. */
function clearPrivateData(): Promise<void> {
  resetStore()
  resetSyncMonitor()
  clearDetailCaches()
  return idbClearAll()
}

function handleUnauthorized() {
  if (state.phase === 'signin' || state.phase === 'register' || state.phase === 'checking' || state.phase === 'corrupt') return
  void clearPrivateData()
  setState({ phase: 'signin' })
}

// Every /api/* (except auth) that answers 401 kicks the user back to the sign-in page.
setUnauthorizedHandler(handleUnauthorized)

let statusSeq = 0

export async function checkAuth(): Promise<void> {
  const seq = ++statusSeq
  setState({ phase: 'checking' })
  try {
    const st = await apiGet<AuthStatus>('/api/auth/status')
    if (seq !== statusSeq) return
    if (st.corrupt) setState({ phase: 'corrupt' })
    else if (st.authenticated) setState({ phase: 'authenticated' })
    else if (st.registered) setState({ phase: 'signin' })
    else setState({ phase: 'register' })
  } catch (err) {
    if (seq !== statusSeq) return
    setState({ phase: 'unreachable', message: (err as Error)?.message || 'Cannot reach itsmine' })
  }
}

function mapCredentialError(err: unknown): AuthFlowError {
  if (err instanceof AuthFlowError) return err
  const name = (err as { name?: string } | null)?.name ?? ''
  const message = (err as Error | null)?.message ?? ''
  switch (name) {
    case 'NotAllowedError':
    case 'AbortError':
      return new AuthFlowError('cancelled', 'The passkey could not be verified, or the prompt was cancelled. Try again.')
    case 'InvalidStateError':
      return new AuthFlowError('invalid_state', 'This device already has a passkey for itsmine. Try signing in instead.')
    case 'SecurityError':
      return new AuthFlowError('security', 'The browser blocked this passkey request. Open itsmine on an HTTPS hostname or localhost.')
    case 'NotSupportedError':
    case 'ConstraintError':
      return new AuthFlowError('unsupported', 'This browser or device does not support passkeys.')
    default:
      return new AuthFlowError('failed', message || 'The passkey request failed.')
  }
}

function mapApiError(err: unknown): AuthFlowError {
  if (err instanceof AuthFlowError) return err
  if (err instanceof ApiHttpError) {
    if (err.status === 400 || err.code === 'verification_failed') {
      return new AuthFlowError('verification_failed', err.message || 'Could not verify the passkey. Try again.')
    }
    if (err.status === 0 || err.code === 'network') {
      return new AuthFlowError('network', err.message || 'Cannot reach itsmine')
    }
    return new AuthFlowError('failed', err.message || 'The request failed.')
  }
  return new AuthFlowError('failed', (err as Error)?.message || 'The request failed.')
}

function requireWebAuthn(): void {
  if (!isWebAuthnAvailable()) {
    throw new AuthFlowError('unsupported', 'This browser does not support passkeys (WebAuthn).')
  }
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    throw new AuthFlowError('insecure', 'Passkeys need a secure context. Open itsmine over HTTPS on a hostname, or use localhost.')
  }
}

export async function registerPasskey(): Promise<void> {
  requireWebAuthn()

  let opts: RegisterOptions
  try {
    opts = await apiPost<RegisterOptions>('/api/auth/register/options', {})
  } catch (err) {
    if (err instanceof ApiHttpError && (err.status === 409 || err.code === 'already_registered')) {
      setState({ phase: 'signin' })
      throw new AuthFlowError('already_registered', 'A passkey is already registered. Sign in instead.')
    }
    throw mapApiError(err)
  }

  let cred: PublicKeyCredential
  try {
    const created = await navigator.credentials.create({
      publicKey: {
        challenge: toArrayBuffer(b64urlDecode(opts.challenge)),
        rp: { id: opts.rp_id, name: opts.rp_name },
        user: {
          id: toArrayBuffer(b64urlDecode(opts.user_id)),
          name: opts.user_name,
          displayName: opts.user_name,
        },
        pubKeyCredParams: (opts.algorithms?.length ? opts.algorithms : [-7, -257]).map((alg) => ({
          type: 'public-key' as const,
          alg,
        })),
        authenticatorSelection: {
          residentKey: 'preferred',
          userVerification: 'required',
        },
        attestation: 'none',
        timeout: 60000,
      },
    })
    if (!created) throw new AuthFlowError('cancelled', 'The passkey prompt was cancelled. Try again.')
    cred = created as PublicKeyCredential
  } catch (err) {
    throw mapCredentialError(err)
  }

  const response = cred.response as AuthenticatorAttestationResponse
  const publicKey = typeof response.getPublicKey === 'function' ? response.getPublicKey() : null
  if (!publicKey) {
    throw new AuthFlowError('unsupported', 'This browser did not return a passkey public key.')
  }
  const algorithm = typeof response.getPublicKeyAlgorithm === 'function' ? response.getPublicKeyAlgorithm() : -7
  const authData = typeof response.getAuthenticatorData === 'function' ? response.getAuthenticatorData() : null

  try {
    await apiPost<Record<string, unknown>>('/api/auth/register', {
      id: cred.id,
      client_data_json: b64urlEncode(new Uint8Array(response.clientDataJSON)),
      authenticator_data: b64urlEncode(new Uint8Array(authData ?? new ArrayBuffer(0))),
      public_key: b64urlEncode(new Uint8Array(publicKey)),
      algorithm,
    })
  } catch (err) {
    if (err instanceof ApiHttpError && (err.status === 409 || err.code === 'already_registered')) {
      setState({ phase: 'signin' })
      throw new AuthFlowError('already_registered', 'A passkey is already registered. Sign in instead.')
    }
    throw mapApiError(err)
  }

  setState({ phase: 'authenticated' })
}

export async function signInWithPasskey(): Promise<void> {
  requireWebAuthn()

  let opts: LoginOptions
  try {
    opts = await apiPost<LoginOptions>('/api/auth/login/options', {})
  } catch (err) {
    if (err instanceof ApiHttpError && (err.status === 409 || err.code === 'not_registered')) {
      setState({ phase: 'register' })
      throw new AuthFlowError('not_registered', 'No passkey is registered yet. Create one first.')
    }
    throw mapApiError(err)
  }

  const allow = Array.isArray(opts.allow_credentials) ? opts.allow_credentials : []
  let cred: PublicKeyCredential
  try {
    const got = await navigator.credentials.get({
      publicKey: {
        challenge: toArrayBuffer(b64urlDecode(opts.challenge)),
        rpId: opts.rp_id,
        allowCredentials: allow.length
          ? allow.map((id) => ({ type: 'public-key' as const, id: toArrayBuffer(b64urlDecode(id)) }))
          : undefined,
        userVerification: 'required',
        timeout: 60000,
      },
    })
    if (!got) throw new AuthFlowError('cancelled', 'The passkey prompt was cancelled. Try again.')
    cred = got as PublicKeyCredential
  } catch (err) {
    throw mapCredentialError(err)
  }

  const response = cred.response as AuthenticatorAssertionResponse
  try {
    await apiPost<Record<string, unknown>>('/api/auth/login', {
      id: cred.id,
      client_data_json: b64urlEncode(new Uint8Array(response.clientDataJSON)),
      authenticator_data: b64urlEncode(new Uint8Array(response.authenticatorData)),
      signature: b64urlEncode(new Uint8Array(response.signature)),
    })
  } catch (err) {
    if (err instanceof ApiHttpError && (err.status === 409 || err.code === 'not_registered')) {
      setState({ phase: 'register' })
      throw new AuthFlowError('not_registered', 'No passkey is registered yet. Create one first.')
    }
    throw mapApiError(err)
  }

  setState({ phase: 'authenticated' })
}

/** Sign out: stop polling, drop all cached private data, and end the server session. */
export async function signOut(): Promise<void> {
  statusSeq++
  const clearing = clearPrivateData()
  setState({ phase: 'signin' })
  try {
    await apiPost<Record<string, unknown>>('/api/auth/logout', {})
  } catch {
    /* local sign-out still clears everything; the next status check decides the rest */
  }
  try {
    await clearing
  } catch {
    /* best effort */
  }
}

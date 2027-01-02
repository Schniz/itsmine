// Pure helpers for passkey (WebAuthn) auth: base64url codec and origin/host classification.
// No DOM, no I/O, safe to unit test.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

const INVERSE: Record<string, number> = (() => {
  const map: Record<string, number> = {}
  for (let i = 0; i < ALPHABET.length; i++) map[ALPHABET.charAt(i)] = i
  return map
})()

/** Base64url encode without padding. */
export function b64urlEncode(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!
    const b1 = bytes[i + 1]
    const b2 = bytes[i + 2]
    out += ALPHABET.charAt(b0 >> 2)
    if (b1 === undefined) {
      out += ALPHABET.charAt((b0 & 0x03) << 4)
      break
    }
    out += ALPHABET.charAt(((b0 & 0x03) << 4) | (b1 >> 4))
    if (b2 === undefined) {
      out += ALPHABET.charAt((b1 & 0x0f) << 2)
      break
    }
    out += ALPHABET.charAt(((b1 & 0x0f) << 2) | (b2 >> 6))
    out += ALPHABET.charAt(b2 & 0x3f)
  }
  return out
}

function decodeChar(ch: string): number {
  const v = INVERSE[ch]
  if (v === undefined) throw new Error('Invalid base64url character')
  return v
}

/** Base64url decode. Accepts missing padding and standard base64 characters. */
export function b64urlDecode(input: string): Uint8Array {
  const s = input.trim().replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
  if (s.length % 4 === 1) throw new Error('Invalid base64url length')
  for (let i = 0; i < s.length; i++) {
    if (INVERSE[s.charAt(i)] === undefined) throw new Error('Invalid base64url character')
  }
  const out = new Uint8Array(Math.floor((s.length * 3) / 4))
  let o = 0
  for (let i = 0; i < s.length; i += 4) {
    const c0 = decodeChar(s.charAt(i))
    const has1 = i + 1 < s.length
    const has2 = i + 2 < s.length
    const has3 = i + 3 < s.length
    const c1 = has1 ? decodeChar(s.charAt(i + 1)) : 0
    const c2 = has2 ? decodeChar(s.charAt(i + 2)) : 0
    const c3 = has3 ? decodeChar(s.charAt(i + 3)) : 0
    out[o++] = (c0 << 2) | (c1 >> 4)
    if (has2) out[o++] = ((c1 & 0x0f) << 4) | (c2 >> 2)
    if (has3) out[o++] = ((c2 & 0x03) << 6) | c3
  }
  return out.subarray(0, o)
}

/** Copy bytes into a standalone ArrayBuffer (BufferSource for WebAuthn). */
export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

function stripBrackets(host: string): string {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

export function isIpv4(host: string): boolean {
  const parts = host.split('.')
  if (parts.length !== 4) return false
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false
    const n = Number(part)
    if (n < 0 || n > 255) return false
  }
  return true
}

export function isIpv6(host: string): boolean {
  const h = stripBrackets(host)
  if (!h.includes(':')) return false
  return /^[0-9a-f:.]+$/i.test(h)
}

export function isIpLiteral(host: string): boolean {
  const h = stripBrackets(host.toLowerCase())
  return isIpv4(h) || isIpv6(h)
}

export function isLoopbackIp(host: string): boolean {
  const h = stripBrackets(host.toLowerCase())
  return h === '127.0.0.1' || h === '::1'
}

export type HostKind = 'ok' | 'loopback-ip' | 'ip' | 'insecure'

/**
 * classifyHost tells whether passkeys can work on this origin.
 * - ok: localhost, a *.localhost name, or any hostname over HTTPS
 * - loopback-ip: 127.0.0.1 or [::1]; offer the same URL on localhost
 * - ip: any other IP address literal; WebAuthn needs a hostname
 * - insecure: plain HTTP on a non-localhost hostname; WebAuthn needs HTTPS
 */
export function classifyHost(protocol: string, hostname: string): HostKind {
  const host = hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost')) return 'ok'
  if (isLoopbackIp(host)) return 'loopback-ip'
  if (isIpLiteral(host)) return 'ip'
  if (protocol === 'https:') return 'ok'
  return 'insecure'
}

/** Rewrite a loopback IP URL to the same URL on localhost. Null if the URL is not a loopback IP. */
export function localhostUrl(href: string): string | null {
  try {
    const url = new URL(href)
    if (!isLoopbackIp(url.hostname)) return null
    url.hostname = 'localhost'
    return url.toString()
  } catch {
    return null
  }
}

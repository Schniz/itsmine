import { describe, expect, test } from 'bun:test'
import { apiGet, setUnauthorizedHandler } from '../src/lib/api'
import { b64urlDecode, b64urlEncode, classifyHost, isIpLiteral, isLoopbackIp, localhostUrl, toArrayBuffer } from '../src/lib/authSupport'

describe('base64url', () => {
  test('encodes without padding', () => {
    const enc = (s: string) => b64urlEncode(new TextEncoder().encode(s))
    expect(enc('')).toBe('')
    expect(enc('f')).toBe('Zg')
    expect(enc('fo')).toBe('Zm8')
    expect(enc('foo')).toBe('Zm9v')
    expect(enc('foobar')).toBe('Zm9vYmFy')
  })

  test('uses the url-safe alphabet', () => {
    expect(b64urlEncode(new Uint8Array([0xff]))).toBe('_w')
    expect(b64urlEncode(new Uint8Array([0xfb, 0xff]))).toBe('-_8')
    expect(b64urlEncode(new Uint8Array([0x00, 0x10, 0x83, 0x10, 0x51, 0x87, 0x20, 0x00, 0x00]))).toBe(
      'ABCDEFGHIAAA'
    )
  })

  test('decodes with and without padding and standard characters', () => {
    expect([...b64urlDecode('Zm9vYmFy')]).toEqual([...new TextEncoder().encode('foobar')])
    expect([...b64urlDecode('-_8')]).toEqual([0xfb, 0xff])
    expect([...b64urlDecode('+/8=')]).toEqual([0xfb, 0xff])
    expect(b64urlDecode('').length).toBe(0)
  })

  test('round-trips every length modulo 3', () => {
    for (let len = 0; len < 32; len++) {
      const bytes = new Uint8Array(len)
      for (let i = 0; i < len; i++) bytes[i] = (i * 37 + 11) & 0xff
      const out = b64urlDecode(b64urlEncode(bytes))
      expect([...out]).toEqual([...bytes])
    }
  })

  test('rejects invalid input', () => {
    expect(() => b64urlDecode('abcde')).toThrow()
    expect(() => b64urlDecode('ab$d')).toThrow()
  })

  test('toArrayBuffer copies bytes', () => {
    const src = new Uint8Array([1, 2, 3])
    const buf = toArrayBuffer(src)
    src[0] = 9
    expect([...new Uint8Array(buf)]).toEqual([1, 2, 3])
    expect(buf instanceof ArrayBuffer).toBe(true)
  })
})

describe('host classification', () => {
  test('localhost and HTTPS hostnames are ok', () => {
    expect(classifyHost('http:', 'localhost')).toBe('ok')
    expect(classifyHost('http:', 'app.localhost')).toBe('ok')
    expect(classifyHost('https:', 'itsmine.example')).toBe('ok')
    expect(classifyHost('https:', 'ItsMine.Example')).toBe('ok')
  })

  test('loopback IPs offer the localhost alias', () => {
    expect(classifyHost('http:', '127.0.0.1')).toBe('loopback-ip')
    expect(classifyHost('https:', '127.0.0.1')).toBe('loopback-ip')
    expect(classifyHost('http:', '[::1]')).toBe('loopback-ip')
    expect(classifyHost('http:', '::1')).toBe('loopback-ip')
    expect(isLoopbackIp('[::1]')).toBe(true)
    expect(isLoopbackIp('127.0.0.1')).toBe(true)
    expect(isLoopbackIp('127.0.0.2')).toBe(false)
  })

  test('other IP literals are blocked', () => {
    expect(classifyHost('https:', '192.168.1.20')).toBe('ip')
    expect(classifyHost('http:', '10.0.0.5')).toBe('ip')
    expect(classifyHost('https:', '[2001:db8::1]')).toBe('ip')
    expect(classifyHost('https:', '0.0.0.0')).toBe('ip')
    expect(isIpLiteral('192.168.1.20')).toBe(true)
    expect(isIpLiteral('[2001:db8::1]')).toBe(true)
    expect(isIpLiteral('itsmine.example')).toBe(false)
    expect(isIpLiteral('999.1.1.1')).toBe(false)
  })

  test('plain HTTP on a hostname is insecure', () => {
    expect(classifyHost('http:', 'itsmine.example')).toBe('insecure')
    expect(classifyHost('http:', '192-168-1-5.example')).toBe('insecure')
  })

  test('localhostUrl keeps port, path, query and hash', () => {
    expect(localhostUrl('http://127.0.0.1:8787/s/chats?q=1#x')).toBe('http://localhost:8787/s/chats?q=1#x')
    expect(localhostUrl('https://[::1]:9000/')).toBe('https://localhost:9000/')
    expect(localhostUrl('http://127.0.0.1/')).toBe('http://localhost/')
    expect(localhostUrl('http://localhost:8787/')).toBeNull()
    expect(localhostUrl('https://itsmine.example/')).toBeNull()
    expect(localhostUrl('http://192.168.1.20:8787/')).toBeNull()
  })
})

describe('auth status', () => {
  test('a corrupt auth state enters the corrupt phase', async () => {
    const original = globalThis.fetch
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ registered: true, authenticated: false, corrupt: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch
    try {
      const { checkAuth, getAuthState } = await import('../src/lib/auth')
      await checkAuth()
      expect(getAuthState()).toEqual({ phase: 'corrupt' })
    } finally {
      globalThis.fetch = original
    }
  })
})

describe('401 handling', () => {
  test('calls the handler for non-auth API 401 and skips auth endpoints', async () => {
    const original = globalThis.fetch
    let calls = 0
    setUnauthorizedHandler(() => {
      calls++
    })
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: { code: 'unauthenticated', message: 'Sign in' } }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch
    try {
      await expect(apiGet('/api/sources')).rejects.toMatchObject({ status: 401, code: 'unauthenticated' })
      expect(calls).toBe(1)
      await expect(apiGet('/api/mcp/settings')).rejects.toMatchObject({ status: 401, code: 'unauthenticated' })
      expect(calls).toBe(2)
      await expect(apiGet('/api/auth/status')).rejects.toMatchObject({ status: 401 })
      expect(calls).toBe(2)
    } finally {
      setUnauthorizedHandler(null)
      globalThis.fetch = original
    }
  })
})

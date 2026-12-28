// Base64 -> bytes -> hex dump for raw message payloads.

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '')
  if (!clean) return new Uint8Array(0)
  try {
    if (typeof atob === 'function') {
      const bin = atob(clean)
      const out = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
      return out
    }
    // Bun / Node fallback
    return new Uint8Array(Buffer.from(clean, 'base64'))
  } catch {
    return new Uint8Array(0)
  }
}

export function bytesToHex(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i++) s += bytes[i]!.toString(16).padStart(2, '0')
  return s
}

export type HexLine = { offset: string; hex: string; ascii: string }

export function hexDumpLines(bytes: Uint8Array, width = 16): HexLine[] {
  const lines: HexLine[] = []
  for (let off = 0; off < bytes.length; off += width) {
    const chunk = bytes.subarray(off, Math.min(bytes.length, off + width))
    let hex = ''
    let ascii = ''
    for (let i = 0; i < width; i++) {
      if (i > 0 && i % 8 === 0) hex += ' '
      if (i < chunk.length) {
        const b = chunk[i]!
        hex += b.toString(16).padStart(2, '0') + ' '
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'
      } else {
        hex += '   '
      }
    }
    lines.push({ offset: off.toString(16).padStart(8, '0'), hex: hex.trimEnd(), ascii })
  }
  return lines
}

export function hexDumpText(bytes: Uint8Array, width = 16): string {
  return hexDumpLines(bytes, width)
    .map((l) => `${l.offset}  ${l.hex.padEnd(width * 3 + 1)} |${l.ascii}|`)
    .join('\n')
}

export function bytesToBase64(bytes: Uint8Array): string {
  const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!
    const b1 = i + 1 < bytes.length ? bytes[i + 1]! : 0
    const b2 = i + 2 < bytes.length ? bytes[i + 2]! : 0
    out += alpha[b0 >> 2]! + alpha[((b0 & 3) << 4) | (b1 >> 4)]!
    out += i + 1 < bytes.length ? alpha[((b1 & 15) << 2) | (b2 >> 6)]! : '='
    out += i + 2 < bytes.length ? alpha[b2 & 63]! : '='
  }
  return out
}

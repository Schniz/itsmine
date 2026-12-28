// Untrusted text helpers. Every message body goes through these; nothing is injected as HTML.

export type TextSegment = { type: 'text' | 'link'; text: string; href?: string }

const URL_RE = /https?:\/\/[^\s<>"'`]+/gi

function stripTrailingPunctuation(url: string): string {
  let end = url.length
  while (end > 0) {
    const ch = url[end - 1]
    if (ch && '.,;:!?'.includes(ch)) {
      end--
      continue
    }
    if (ch === ')') {
      const opens = (url.slice(0, end).match(/\(/g) ?? []).length
      const closes = (url.slice(0, end).match(/\)/g) ?? []).length
      if (closes > opens) {
        end--
        continue
      }
    }
    if (ch === ']') {
      const opens = (url.slice(0, end).match(/\[/g) ?? []).length
      const closes = (url.slice(0, end).match(/\]/g) ?? []).length
      if (closes > opens) {
        end--
        continue
      }
    }
    if (ch === '}') {
      const opens = (url.slice(0, end).match(/\{/g) ?? []).length
      const closes = (url.slice(0, end).match(/\}/g) ?? []).length
      if (closes > opens) {
        end--
        continue
      }
    }
    break
  }
  return url.slice(0, end)
}

/** True only for absolute http/https URLs. Other schemes stay plain text. */
export function isSafeHttpUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

/** Split text into plain spans and http/https links. */
export function tokenizeLinks(text: string): TextSegment[] {
  const out: TextSegment[] = []
  let last = 0
  URL_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = URL_RE.exec(text))) {
    const start = m.index
    const raw = m[0]!
    const url = stripTrailingPunctuation(raw)
    if (!url || !isSafeHttpUrl(url)) continue
    if (start > last) out.push({ type: 'text', text: text.slice(last, start) })
    out.push({ type: 'link', text: url, href: url })
    last = start + url.length
    URL_RE.lastIndex = start + url.length
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) })
  return out
}

export type HighlightSegment = { text: string; match: boolean }

/** Case-insensitive match segments for search results. */
export function highlightSegments(text: string, query: string): HighlightSegment[] {
  const q = query.trim()
  if (!q) return [{ text, match: false }]
  const lower = text.toLowerCase()
  const needle = q.toLowerCase()
  const out: HighlightSegment[] = []
  let i = 0
  while (i < text.length) {
    const at = lower.indexOf(needle, i)
    if (at < 0) {
      out.push({ text: text.slice(i), match: false })
      break
    }
    if (at > i) out.push({ text: text.slice(i, at), match: false })
    out.push({ text: text.slice(at, at + needle.length), match: true })
    i = at + needle.length
  }
  if (!out.length) out.push({ text, match: false })
  return out
}

/** Short snippet around the first match, with ellipses. */
export function snippetAround(text: string, query: string, radius = 60): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const q = query.trim()
  if (!q) return flat.slice(0, radius * 2) + (flat.length > radius * 2 ? '…' : '')
  const at = flat.toLowerCase().indexOf(q.toLowerCase())
  if (at < 0) return flat.slice(0, radius * 2) + (flat.length > radius * 2 ? '…' : '')
  const start = Math.max(0, at - radius)
  const end = Math.min(flat.length, at + q.length + radius)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < flat.length ? '…' : ''
  return prefix + flat.slice(start, end) + suffix
}

/** Plain preview line for a message, replacing newlines with spaces. */
export function singleLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

export function previewForMessage(parts: { kind: string; text: string; file_name?: string | null }): string {
  const t = singleLine(parts.text)
  if (t) return t
  switch (parts.kind) {
    case 'image':
      return parts.file_name ? `📷 ${parts.file_name}` : '📷 Photo'
    case 'video':
      return parts.file_name ? `🎬 ${parts.file_name}` : '🎬 Video'
    case 'audio':
      return '🎤 Voice message'
    case 'document':
      return parts.file_name ? `📄 ${parts.file_name}` : '📄 Document'
    case 'sticker':
      return 'Sticker'
    case 'revoke':
      return 'Message deleted'
    case 'reaction':
      return 'Reaction'
    case 'edit':
      return 'Edited message'
    case 'other':
      return 'Unsupported message'
    default:
      return ''
  }
}

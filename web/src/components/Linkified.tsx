// Renders untrusted text as text, with http/https URLs as safe links. Never HTML.
import { highlightSegments, tokenizeLinks } from '../lib/text'

function Highlighted({ text, query }: { text: string; query?: string }) {
  if (!query) return <>{text}</>
  return (
    <>
      {highlightSegments(text, query).map((seg, i) =>
        seg.match ? (
          <mark key={i} className="hl">
            {seg.text}
          </mark>
        ) : (
          <span key={i}>{seg.text}</span>
        )
      )}
    </>
  )
}

export function Linkified({
  text,
  query,
  className,
  preserveNewlines = true,
}: {
  text: string
  query?: string
  className?: string
  preserveNewlines?: boolean
}) {
  if (!text) return null
  const segments = tokenizeLinks(text)
  return (
    <span className={`linkified${preserveNewlines ? ' preserve' : ''}${className ? ' ' + className : ''}`} dir="auto">
      {segments.map((seg, i) => {
        if (seg.type === 'link') {
          return (
            <a
              key={i}
              className="link"
              href={seg.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => e.stopPropagation()}
            >
              {query ? <Highlighted text={seg.text} query={query} /> : seg.text}
            </a>
          )
        }
        return (
          <span key={i}>
            <Highlighted text={seg.text} query={query} />
          </span>
        )
      })}
    </span>
  )
}

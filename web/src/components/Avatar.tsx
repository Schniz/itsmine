import { hueFor, initials } from '../lib/format'
import { Icon } from '../icons'

export function Avatar({
  name,
  id,
  size = 20,
  group = false,
  square = false,
}: {
  name: string
  id: string
  size?: number
  group?: boolean
  square?: boolean
}) {
  const hue = hueFor(id || name)
  const bg = `hsl(${hue} 42% 42%)`
  return (
    <span
      className={`avatar${square ? ' avatar-square' : ''}`}
      style={{
        width: size,
        height: size,
        background: bg,
        fontSize: Math.max(9, Math.round(size * 0.44)),
        borderRadius: square ? Math.max(4, size * 0.25) : '50%',
      }}
      aria-hidden="true"
    >
      {group ? <Icon name="users" size={Math.round(size * 0.62)} /> : initials(name)}
    </span>
  )
}

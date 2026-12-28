import { formatShortcut, useShortcutHint } from '@ui-sdk/react/shortcuts'

/** Shows keys formatted for the current platform (e.g. ⌘K). */
export function Kbd({ keys }: { keys: string }) {
  const hint = useShortcutHint(keys)
  return <kbd className="kbd">{hint.text}</kbd>
}

/** Static formatting for lists rendered outside a hook (help panel rows). */
export function kbdText(keys: string): string {
  return formatShortcut(keys).replace(/[\u2066\u2067\u2068\u2069]/g, '')
}

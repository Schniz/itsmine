// Shortcut reference for the help panel. The live bindings are registered with useShortcut().
// Keys use ui-sdk syntax: "mod" is ⌘ on Apple platforms and Ctrl elsewhere; "then" is a chord.

export type ShortcutEntry = {
  keys: string
  description: string
}

export type ShortcutSection = {
  title: string
  entries: ShortcutEntry[]
}

export const SHORTCUT_SECTIONS: ShortcutSection[] = [
  {
    title: 'General',
    entries: [
      { keys: 'mod+k', description: 'Open command menu' },
      { keys: '/', description: 'Global search' },
      { keys: '?', description: 'Show keyboard shortcuts' },
      { keys: 'escape', description: 'Go back / close panel / clear' },
      { keys: '[', description: 'Toggle sidebar' },
      { keys: 'shift+v', description: 'Display options' },
      { keys: 'f', description: 'Filter the current view' },
      { keys: 'shift+f', description: 'Clear all filters' },
    ],
  },
  {
    title: 'Navigate',
    entries: [
      { keys: 'g then c', description: 'Go to all chats' },
      { keys: 'g then o', description: 'Go to contacts' },
      { keys: 'g then m', description: 'Go to media gallery' },
      { keys: 'g then s', description: 'Go to search' },
      { keys: 'g then a', description: 'Go to accounts' },
      { keys: 'g then t', description: 'Go to transactions' },
    ],
  },
  {
    title: 'Open menus',
    entries: [
      { keys: 'o then c', description: 'Open a chat…' },
      { keys: 'o then o', description: 'Open a contact…' },
      { keys: 'o then a', description: 'Open an account…' },
      { keys: 'o then t', description: 'Open a transaction…' },
    ],
  },
  {
    title: 'Lists and rows',
    entries: [
      { keys: 'j', description: 'Move down' },
      { keys: 'k', description: 'Move up' },
      { keys: 'down', description: 'Move down' },
      { keys: 'up', description: 'Move up' },
      { keys: 'enter', description: 'Open selected row' },
      { keys: 'o', description: 'Open selected row' },
      { keys: 'shift+j', description: 'Next item while in detail view' },
      { keys: 'shift+k', description: 'Previous item while in detail view' },
      { keys: 'x', description: 'Select / deselect row' },
      { keys: 'space', description: 'Peek selected row' },
      { keys: 'mod+a', description: 'Select all rows' },
      { keys: 'shift+click', description: 'Select a range' },
      { keys: 'mod+click', description: 'Add to selection' },
      { keys: 'escape', description: 'Clear selection' },
    ],
  },
  {
    title: 'Copy',
    entries: [
      { keys: 'mod+.', description: 'Copy ID of selected row' },
      { keys: 'mod+shift+,', description: 'Copy link to selected row' },
    ],
  },
  {
    title: 'Detail',
    entries: [
      { keys: 'j', description: 'Next message in a chat' },
      { keys: 'k', description: 'Previous message in a chat' },
      { keys: 'enter', description: 'Inspect selected message' },
      { keys: 'shift+j', description: 'Inspect next message' },
      { keys: 'shift+k', description: 'Inspect previous message' },
      { keys: 'escape', description: 'Close detail panel' },
    ],
  },
]

export const ALL_SHORTCUTS: ShortcutEntry[] = SHORTCUT_SECTIONS.flatMap((s) => s.entries)

/** Human readable keys for a shortcut, e.g. "g then c" -> "G C", "mod+k" -> "⌘K". */
export function plainKeys(keys: string): string[] {
  return keys.split(' then ').map((step) =>
    step
      .split('+')
      .map((part) => {
        const p = part.trim().toLowerCase()
        if (p === 'mod') return '⌘'
        if (p === 'shift') return '⇧'
        if (p === 'alt') return '⌥'
        if (p === 'enter') return '↵'
        if (p === 'escape') return 'Esc'
        if (p === 'space') return 'Space'
        if (p === 'down') return '↓'
        if (p === 'up') return '↑'
        if (p === 'click') return 'Click'
        if (p === 'then') return ''
        return p.length === 1 ? p.toUpperCase() : p[0]!.toUpperCase() + p.slice(1)
      })
      .filter(Boolean)
      .join('')
  )
}

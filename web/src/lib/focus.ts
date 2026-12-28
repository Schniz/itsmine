// What the keyboard cursor / open detail currently points at. Let views publish it for the
// contextual command menu and copy shortcuts.
import { useEffect, useState } from 'react'

export type FocusItem =
  | { kind: 'chat'; source: string; id: string; name: string }
  | { kind: 'contact'; source: string; id: string; name: string }
  | {
      kind: 'message'
      source: string
      chatId: string
      chatName: string
      id: string
      text: string
      msgKind: string
      targetId: string
      hasMedia: boolean
      fileName?: string
    }
  | {
      kind: 'txn'
      source: string
      key: string
      description: string
      accountId: string
      institution: string
      category: string
      status: string
      txnKind: string
      date: string
    }
  | { kind: 'account'; source: string; id: string; institution: string; currency: string }

export type FocusState = {
  item: FocusItem | null
  link: string | null
  /** Number of rows in a multi-selection, when the view supports x-select. */
  selectedCount: number
  selectedKeys: string[]
  source: string | null
}

let current: FocusState = { item: null, link: null, selectedCount: 0, selectedKeys: [], source: null }
const listeners = new Set<() => void>()

export function setFocus(next: Partial<FocusState> | null) {
  const merged: FocusState = next
    ? {
        item: next.item ?? null,
        link: next.link ?? null,
        selectedCount: next.selectedCount ?? 0,
        selectedKeys: next.selectedKeys ?? [],
        source: next.source ?? null,
      }
    : { item: null, link: null, selectedCount: 0, selectedKeys: [], source: null }
  current = merged
  for (const l of listeners) l()
}

export function getFocus(): FocusState {
  return current
}

export function subscribeFocus(l: () => void): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useFocus(): FocusState {
  const [snap, setSnap] = useState(current)
  useEffect(() => {
    setSnap(current)
    return subscribeFocus(() => setSnap(current))
  }, [])
  return snap
}

/** Publish focus from a view while it is mounted; clears on unmount. */
export function useFocusEffect(state: FocusState | null, deps: unknown[]) {
  useEffect(() => {
    if (state) setFocus(state)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => {
    return () => setFocus(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

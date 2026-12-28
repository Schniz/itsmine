import { createContext, useContext } from 'react'
import type { Account, Balance, Chat, Contact, Message, Txn } from './lib/types'

export type ThemePref = 'dark' | 'light' | 'system'

export type DisplayOptions = {
  density: 'comfortable' | 'compact'
  chatGroup: 'recency' | 'none'
  previews: boolean
}

export type Favorites = Record<string, { chats: string[]; accounts: string[] }>

export type PeekPayload =
  | { type: 'chat'; source: string; chat: Chat; key: string }
  | { type: 'contact'; source: string; contact: Contact; key: string }
  | { type: 'txn'; source: string; txn: Txn; key: string }
  | { type: 'account'; source: string; account: Account; balances?: Balance[]; key: string }
  | { type: 'message'; source: string; message: Message; key: string; chatName?: string }

export type LightboxState = { source: string; message: Message }

export type AppContextValue = {
  now: number
  theme: ThemePref
  effectiveTheme: 'dark' | 'light'
  setTheme: (t: ThemePref) => void
  sidebarCollapsed: boolean
  setSidebarCollapsed: (v: boolean) => void
  toggleSidebar: () => void
  favorites: Favorites
  toggleFavorite: (source: string, kind: 'chat' | 'account', id: string) => void
  isFavorite: (source: string, kind: 'chat' | 'account', id: string) => boolean
  display: DisplayOptions
  setDisplay: (patch: Partial<DisplayOptions>) => void
  rowHeight: number
  openCommand: (page?: string | null) => void
  openShortcuts: () => void
  lightbox: LightboxState | null
  openLightbox: (source: string, message: Message) => void
  closeLightbox: () => void
  copyText: (text: string, label?: string) => void
  copyId: (id: string, label?: string) => void
  copyLink: (pathOrUrl: string, label?: string) => void
  peek: PeekPayload | null
  setPeek: (p: PeekPayload | null) => void
  findRowEl: (key: string) => HTMLElement | null
}

export const AppContext = createContext<AppContextValue | null>(null)

export function useApp(): AppContextValue {
  const v = useContext(AppContext)
  if (!v) throw new Error('AppContext missing')
  return v
}

export function findRowEl(key: string): HTMLElement | null {
  try {
    const sel = `[data-row-key="${CSS.escape(key)}"]`
    const els = document.querySelectorAll<HTMLElement>(sel)
    for (const el of els) {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) return el
    }
    return els[0] ?? null
  } catch {
    return null
  }
}

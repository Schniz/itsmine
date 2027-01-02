// URL <-> route mapping and a tiny History API router with back/forward and per-entry view state.
import { useSyncExternalStore } from 'react'
import { EMPTY_FILTERS, type GroupBy, type TxnFilters } from './transactions'

export type ChatFilter = { q: string; kind: string; sender: string }
export const EMPTY_CHAT_FILTER: ChatFilter = { q: '', kind: '', sender: '' }

export type Route =
  | { view: 'root' }
  | { view: 'mcp-settings' }
  | { view: 'chats'; source: string }
  | {
      view: 'chat'
      source: string
      chatId: string
      messageId: string | null
      filter: ChatFilter
      jump: string | null
    }
  | { view: 'contacts'; source: string; contactId: string | null; q: string }
  | { view: 'media'; source: string }
  | { view: 'search'; source: string; q: string }
  | { view: 'accounts'; source: string; accountId: string | null }
  | { view: 'transactions'; source: string; key: string | null; filters: TxnFilters; group: GroupBy }

function enc(s: string): string {
  return encodeURIComponent(s)
}

function safeDec(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

function splitList(params: URLSearchParams, key: string): string[] {
  const raw = params.get(key)
  if (!raw) return []
  return raw
    .split(',')
    .map((s) => s)
    .filter((s) => s !== '')
}

function setList(params: URLSearchParams, key: string, values: string[]) {
  if (values.length) params.set(key, values.join(','))
}

export function parseRoute(pathname: string, search: string): Route {
  const params = new URLSearchParams(search)
  let parts = pathname.split('/').filter(Boolean)
  if (parts[0] === 'settings' && (parts.length === 1 || (parts.length === 2 && parts[1] === 'mcp'))) {
    return { view: 'mcp-settings' }
  }
  if (parts[0] === 's' && parts[1]) {
    const source = safeDec(parts[1])
    const section = parts[2] ?? ''
    if (section === 'chats') {
      if (parts.length >= 4 && parts[3]) {
        const chatId = safeDec(parts.slice(3).join('/'))
        return {
          view: 'chat',
          source,
          chatId,
          messageId: params.get('m') || null,
          filter: { q: params.get('q') ?? '', kind: params.get('kind') ?? '', sender: params.get('sender') ?? '' },
          jump: params.get('j') || null,
        }
      }
      return { view: 'chats', source }
    }
    if (section === 'contacts') {
      const contactId = parts[3] ? safeDec(parts.slice(3).join('/')) : null
      return { view: 'contacts', source, contactId, q: params.get('q') ?? '' }
    }
    if (section === 'media') {
      return { view: 'media', source }
    }
    if (section === 'search') {
      return { view: 'search', source, q: params.get('q') ?? '' }
    }
    if (section === 'accounts') {
      const accountId = parts[3] ? safeDec(parts.slice(3).join('/')) : null
      return { view: 'accounts', source, accountId }
    }
    if (section === 'transactions') {
      const key = parts[3] ? safeDec(parts.slice(3).join('/')) : null
      const filters: TxnFilters = {
        ...EMPTY_FILTERS,
        q: params.get('q') ?? '',
        account: splitList(params, 'account'),
        institution: splitList(params, 'institution'),
        category: splitList(params, 'category'),
        status: splitList(params, 'status'),
        kind: splitList(params, 'kind'),
        currency: splitList(params, 'currency'),
        from: params.get('from') ?? '',
        to: params.get('to') ?? '',
      }
      const g = params.get('group')
      const group: GroupBy = g === 'account' || g === 'category' || g === 'none' ? g : 'month'
      return { view: 'transactions', source, key, filters, group }
    }
  }
  if (parts.length === 0) return { view: 'root' }
  // Unknown path: treat as root (SPA fallback).
  return { view: 'root' }
}

export function routeToUrl(route: Route): string {
  switch (route.view) {
    case 'root':
      return '/'
    case 'mcp-settings':
      return '/settings/mcp'
    case 'chats':
      return `/s/${enc(route.source)}/chats`
    case 'chat': {
      const p = new URLSearchParams()
      if (route.messageId) p.set('m', route.messageId)
      if (route.filter.q) p.set('q', route.filter.q)
      if (route.filter.kind) p.set('kind', route.filter.kind)
      if (route.filter.sender) p.set('sender', route.filter.sender)
      if (route.jump) p.set('j', route.jump)
      const s = p.toString()
      return `/s/${enc(route.source)}/chats/${enc(route.chatId)}${s ? '?' + s : ''}`
    }
    case 'contacts': {
      const p = new URLSearchParams()
      if (route.q) p.set('q', route.q)
      const s = p.toString()
      return `/s/${enc(route.source)}/contacts${route.contactId ? '/' + enc(route.contactId) : ''}${s ? '?' + s : ''}`
    }
    case 'media':
      return `/s/${enc(route.source)}/media`
    case 'search': {
      const p = new URLSearchParams()
      if (route.q) p.set('q', route.q)
      const s = p.toString()
      return `/s/${enc(route.source)}/search${s ? '?' + s : ''}`
    }
    case 'accounts':
      return `/s/${enc(route.source)}/accounts${route.accountId ? '/' + enc(route.accountId) : ''}`
    case 'transactions': {
      const p = new URLSearchParams()
      const f = route.filters
      if (f.q) p.set('q', f.q)
      setList(p, 'account', f.account)
      setList(p, 'institution', f.institution)
      setList(p, 'category', f.category)
      setList(p, 'status', f.status)
      setList(p, 'kind', f.kind)
      setList(p, 'currency', f.currency)
      if (f.from) p.set('from', f.from)
      if (f.to) p.set('to', f.to)
      if (route.group !== 'month') p.set('group', route.group)
      const s = p.toString()
      return `/s/${enc(route.source)}/transactions${route.key ? '/' + enc(route.key) : ''}${s ? '?' + s : ''}`
    }
  }
}

/** The active source name for a source-scoped route, or null for global views. */
export function routeSource(route: Route): string | null {
  return route.view === 'root' || route.view === 'mcp-settings' ? null : route.source
}

/** The default view URL for a source. */
export function defaultUrlForSource(source: { name: string; kind: 'chat' | 'ledger' }): string {
  return source.kind === 'chat' ? `/s/${enc(source.name)}/chats` : `/s/${enc(source.name)}/transactions`
}

// ---------------------------------------------------------------------------
// Browser integration

export type LocationState = {
  pathname: string
  search: string
  key: string
  openedFrom: string | null
}

type Listener = () => void
const listeners = new Set<Listener>()

function randomKey(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
}

function readHistoryKey(): string {
  const st = window.history.state as { key?: string; openedFrom?: string | null } | null
  if (st && typeof st.key === 'string' && st.key) return st.key
  const key = randomKey()
  try {
    window.history.replaceState({ ...(st ?? {}), key, openedFrom: st?.openedFrom ?? null }, '', window.location.href)
  } catch {
    /* ignore */
  }
  return key
}

function snapshotFromWindow(): LocationState {
  const st = window.history.state as { key?: string; openedFrom?: string | null } | null
  return {
    pathname: window.location.pathname,
    search: window.location.search,
    key: (st && typeof st.key === 'string' && st.key) || randomKey(),
    openedFrom: st?.openedFrom ?? null,
  }
}

const hasWindow = typeof window !== 'undefined'
let current: LocationState = hasWindow
  ? snapshotFromWindow()
  : { pathname: '/', search: '', key: 'server', openedFrom: null }
if (hasWindow) {
  window.addEventListener('popstate', () => {
    readHistoryKey()
    current = snapshotFromWindow()
    for (const l of listeners) l()
  })
}

const viewStates = new Map<string, Record<string, unknown>>()

export function saveViewState(key: string, patch: Record<string, unknown>) {
  const prev = viewStates.get(key) ?? {}
  viewStates.set(key, { ...prev, ...patch })
}

export function getViewState<T = Record<string, unknown>>(key: string): T | undefined {
  return viewStates.get(key) as T | undefined
}

export function navigate(
  url: string,
  opts: { replace?: boolean; openedFrom?: string | null; newKey?: boolean } = {}
) {
  if (opts.replace) {
    const prevState = (window.history.state ?? {}) as { key?: string; openedFrom?: string | null }
    const key = opts.newKey ? randomKey() : prevState.key || current.key
    const openedFrom = opts.openedFrom !== undefined ? opts.openedFrom : prevState.openedFrom ?? null
    window.history.replaceState({ ...prevState, key, openedFrom }, '', url)
    current = snapshotFromWindow()
  } else {
    const key = randomKey()
    window.history.pushState({ key, openedFrom: opts.openedFrom ?? null }, '', url)
    current = snapshotFromWindow()
  }
  for (const l of listeners) l()
}

export function back() {
  window.history.back()
}

/** Close a detail sub-route: go back if we pushed it, otherwise replace to the fallback URL. */
export function closeDetail(fallbackUrl: string) {
  if (current.openedFrom) {
    window.history.back()
  } else {
    navigate(fallbackUrl, { replace: true })
  }
}

export function subscribeLocation(l: Listener): () => void {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function getLocation(): LocationState {
  return current
}

export function useLocation(): LocationState {
  return useSyncExternalStore(subscribeLocation, getLocation, getLocation)
}

export function useRoute(): Route {
  const loc = useLocation()
  return parseRoute(loc.pathname, loc.search)
}

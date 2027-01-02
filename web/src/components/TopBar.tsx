import { Tooltip, TooltipArrow, TooltipContent, TooltipShortcut, TooltipTrigger } from '@ui-sdk/react/tooltip'
import { useEffect, useRef } from 'react'
import { useApp } from '../context'
import { Icon } from '../icons'
import { navigate, routeSource, routeToUrl, useLocation, useRoute, type LocationState, type Route } from '../lib/router'
import { defaultUrlForSource } from '../lib/router'
import { useIsPhone } from '../lib/hooks'
import { useStoreSelector } from '../lib/store'
import { EMPTY_CHAT_FILTER } from '../lib/router'
import { EMPTY_FILTERS, describeFilters, hasActiveFilters, categoryLabel } from '../lib/transactions'
import { openViewFilter, setFilterAnchor } from '../lib/viewControls'
import type { Account, Chat, Contact, Txn } from '../lib/types'
import { DisplayMenu } from './DisplayMenu'

type Crumb = { label: string; to?: string; title?: string }

type CrumbData = {
  sources: { name: string; kind: 'chat' | 'ledger'; revision: string }[]
  chats: Chat[] | null
  contacts: Contact[] | null
  accounts: Account[] | null
  transactions: Txn[] | null
  chatName: string | null
  threadChatName: string | null
}

function buildCrumbs(route: Route, d: CrumbData): { crumbs: Crumb[]; sourceLabel: string; sourceKind: string } {
  if (route.view === 'root') return { crumbs: [], sourceLabel: '', sourceKind: '' }
  if (route.view === 'mcp-settings')
    return { crumbs: [{ label: 'Settings' }, { label: 'MCP settings' }], sourceLabel: '', sourceKind: '' }
  const source = d.sources.find((s) => s.name === route.source)
  const sourceLabel = source?.name ?? route.source
  const kind = source?.kind ?? 'chat'
  const root: Crumb = { label: sourceLabel, to: defaultUrlForSource({ name: route.source, kind: source?.kind ?? 'chat' }) }
  const crumbs: Crumb[] = [root]
  switch (route.view) {
    case 'chats':
      crumbs.push({ label: 'All chats' })
      break
    case 'chat': {
      crumbs.push({ label: 'All chats', to: `/s/${encodeURIComponent(route.source)}/chats` })
      const name = d.chatName || d.threadChatName || route.chatId
      crumbs.push({
        label: name,
        to: route.messageId ? routeToUrl({ ...route, messageId: null, jump: null }) : undefined,
        title: route.chatId,
      })
      if (route.messageId) crumbs.push({ label: 'Message', title: route.messageId })
      break
    }
    case 'contacts': {
      crumbs.push({ label: 'Contacts', to: `/s/${encodeURIComponent(route.source)}/contacts` })
      if (route.contactId) {
        const c = d.contacts?.find((x) => x.id === route.contactId)
        crumbs.push({ label: c?.name || c?.push_name || route.contactId, title: route.contactId })
      }
      break
    }
    case 'media':
      crumbs.push({ label: 'Media' })
      break
    case 'search':
      crumbs.push({ label: 'Search' })
      break
    case 'accounts': {
      crumbs.push({ label: 'Accounts', to: `/s/${encodeURIComponent(route.source)}/accounts` })
      if (route.accountId) {
        const a = d.accounts?.find((x) => x.id === route.accountId)
        crumbs.push({ label: a ? `${a.institution} · ${a.currency}` : route.accountId, title: route.accountId })
      }
      break
    }
    case 'transactions': {
      crumbs.push({ label: 'Transactions', to: `/s/${encodeURIComponent(route.source)}/transactions` })
      if (route.key) {
        const t = d.transactions?.find((x) => x.key === route.key)
        crumbs.push({ label: t?.description || route.key, title: route.key })
      }
      break
    }
  }
  return { crumbs, sourceLabel, sourceKind: kind }
}

function backActionFor(route: Route, loc: LocationState, sourceKind: string): (() => void) | null {
  if (route.view === 'root' || route.view === 'chats' || route.view === 'mcp-settings') return null
  const base = `/s/${encodeURIComponent(route.source)}`
  const sourceHome = () =>
    navigate(sourceKind === 'ledger' ? `${base}/transactions` : `${base}/chats`)
  switch (route.view) {
    case 'chat': {
      // Detail panels have their own back button in the panel header.
      if (route.messageId) return null
      return () => {
        if (loc.openedFrom) window.history.back()
        else navigate(`${base}/chats`, { replace: true })
      }
    }
    case 'contacts':
      if (route.contactId) return null
      return sourceHome
    case 'accounts':
      if (route.accountId) return null
      return sourceHome
    case 'transactions':
      if (route.key) return null
      return sourceHome
    default:
      return sourceHome
  }
}

export function TopBar() {
  const app = useApp()
  const route = useRoute()
  const loc = useLocation()
  const isPhone = useIsPhone()
  const sources = useStoreSelector((s) => s.sources)
  const chatSource = routeSource(route)
  const chats = useStoreSelector((s) => (chatSource ? s.data[chatSource]?.chats ?? null : null))
  const contacts = useStoreSelector((s) => (chatSource ? s.data[chatSource]?.contacts ?? null : null))
  const accounts = useStoreSelector((s) => (chatSource ? s.data[chatSource]?.accounts ?? null : null))
  const transactions = useStoreSelector((s) => (chatSource ? s.data[chatSource]?.transactions ?? null : null))
  const chatName = useStoreSelector((s) =>
    route.view === 'chat' ? s.data[route.source]?.chats?.find((c) => c.id === route.chatId)?.name ?? null : null
  )
  const threadChatName = useStoreSelector((s) =>
    route.view === 'chat' ? s.data[route.source]?.threads[route.chatId]?.messages[0]?.chat_name ?? null : null
  )
  const { crumbs, sourceKind } = buildCrumbs(route, { sources, chats, contacts, accounts, transactions, chatName, threadChatName })
  const backAction = isPhone ? backActionFor(route, loc, sourceKind) : null

  type Chip = { id: string; label: string; value: string; remove: () => void }
  let chips: Chip[] = []
  let clearAll: (() => void) | null = null
  let filterAvailable = false

  if (route.view === 'transactions') {
    filterAvailable = true
    const f = route.filters
    chips = describeFilters(f).map((c) => ({
      id: `${c.id}:${c.value}`,
      label: c.label,
      value: c.value,
      remove: () => navigate(routeToUrl({ ...route, filters: c.remove(f) }), { replace: true }),
    }))
    if (hasActiveFilters(f)) {
      clearAll = () => navigate(routeToUrl({ ...route, filters: EMPTY_FILTERS }), { replace: true })
    }
  } else if (route.view === 'chat') {
    filterAvailable = true
    const f = route.filter
    if (f.q)
      chips.push({
        id: 'q',
        label: 'Search',
        value: f.q,
        remove: () => navigate(routeToUrl({ ...route, filter: { ...f, q: '' } }), { replace: true }),
      })
    if (f.kind)
      chips.push({
        id: 'kind',
        label: 'Kind',
        value: f.kind,
        remove: () => navigate(routeToUrl({ ...route, filter: { ...f, kind: '' } }), { replace: true }),
      })
    if (f.sender)
      chips.push({
        id: 'sender',
        label: 'Sender',
        value: f.sender,
        remove: () => navigate(routeToUrl({ ...route, filter: { ...f, sender: '' } }), { replace: true }),
      })
    if (f.q || f.kind || f.sender) {
      clearAll = () => navigate(routeToUrl({ ...route, filter: EMPTY_CHAT_FILTER }), { replace: true })
    }
  } else if (route.view === 'contacts') {
    filterAvailable = true
    if (route.q) {
      chips.push({
        id: 'q',
        label: 'Search',
        value: route.q,
        remove: () => navigate(routeToUrl({ ...route, q: '' }), { replace: true }),
      })
      clearAll = () => navigate(routeToUrl({ ...route, q: '' }), { replace: true })
    }
  } else if (route.view === 'search') {
    filterAvailable = true
  }

  const sourceName = chatSource
  const filterAnchorRef = useRef<HTMLSpanElement | null>(null)
  useEffect(() => {
    setFilterAnchor(filterAnchorRef.current)
    return () => setFilterAnchor(null)
  }, [filterAvailable])

  return (
    <header className={`topbar topbar-${route.view}`}>
      <Tooltip shortcut="[">
        <TooltipTrigger
          className="icon-btn topbar-icon"
          aria-label={isPhone ? 'Open navigation' : 'Toggle sidebar'}
          onClick={app.toggleSidebar}
        >
          <Icon name="panelLeft" size={isPhone ? 18 : 15} />
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {isPhone ? 'Navigation' : 'Toggle sidebar'}
          <TooltipShortcut />
          <TooltipArrow />
        </TooltipContent>
      </Tooltip>

      {backAction && (
        <button className="icon-btn topbar-icon topbar-back" aria-label="Back" onClick={backAction}>
          <Icon name="chevronLeft" size={18} />
        </button>
      )}

      <nav className="crumbs" aria-label="Breadcrumb">
        {crumbs.map((c, i) => (
          <span key={i} className="crumb-wrap">
            {i > 0 && <Icon name="chevronRight" size={12} className="crumb-sep" />}
            {c.to && i < crumbs.length - 1 ? (
              <button className="crumb crumb-link" onClick={() => navigate(c.to!)} title={c.title}>
                <span dir="auto">{c.label}</span>
              </button>
            ) : (
              <span className={`crumb crumb-current${i === crumbs.length - 1 ? ' last' : ''}`} title={c.title} dir="auto">
                {c.label}
              </span>
            )}
          </span>
        ))}
      </nav>

      <div className="topbar-chips">
        {chips.map((chip) => (
          <span key={chip.id} className="chip">
            <span className="chip-label">{chip.label}</span>
            <span className="chip-value" dir="auto">
              {chip.id.startsWith('category:') ? categoryLabel(chip.value) : chip.value}
            </span>
            <button className="chip-x" aria-label={`Remove ${chip.label} filter`} onClick={chip.remove}>
              <Icon name="x" size={11} />
            </button>
          </span>
        ))}
        {clearAll && (
          <Tooltip shortcut="shift+f">
            <TooltipTrigger className="chip chip-clear" onClick={clearAll}>
              Clear all
            </TooltipTrigger>
            <TooltipContent side="bottom">
              Clear all filters
              <TooltipShortcut />
              <TooltipArrow />
            </TooltipContent>
          </Tooltip>
        )}
      </div>

      <div className="topbar-right">
        {sourceName && (
          <Tooltip shortcut="/">
            <TooltipTrigger
              className="icon-btn topbar-icon"
              aria-label="Search"
              onClick={() => {
                navigate(`/s/${encodeURIComponent(sourceName)}/search`)
              }}
            >
              <Icon name="search" size={15} />
            </TooltipTrigger>
            <TooltipContent side="bottom">
              Search
              <TooltipShortcut />
              <TooltipArrow />
            </TooltipContent>
          </Tooltip>
        )}
        {filterAvailable && (
          <span ref={filterAnchorRef} className="topbar-anchor">
            <Tooltip shortcut="f">
              <TooltipTrigger className="icon-btn topbar-icon" aria-label="Filter" onClick={() => openViewFilter()}>
                <Icon name="filter" size={15} />
                {chips.length > 0 && <span className="filter-count topbar-filter-count">{chips.length}</span>}
              </TooltipTrigger>
              <TooltipContent side="bottom">
                Filter
                <TooltipShortcut />
                <TooltipArrow />
              </TooltipContent>
            </Tooltip>
          </span>
        )}
        <DisplayMenu />
      </div>
    </header>
  )
}

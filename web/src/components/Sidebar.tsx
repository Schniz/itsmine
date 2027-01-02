import { Menu, MenuContent, MenuGroupLabel, MenuItemIndicator, MenuRadioGroup, MenuRadioItem, MenuTrigger } from '@ui-sdk/react/menu'
import { Tooltip, TooltipContent, TooltipShortcut, TooltipTrigger, TooltipArrow } from '@ui-sdk/react/tooltip'
import { useEffect, useRef } from 'react'
import { useApp } from '../context'
import { Icon } from '../icons'
import { signOut } from '../lib/auth'
import { defaultUrlForSource, navigate, routeSource, routeToUrl, useRoute } from '../lib/router'
import { ensureSource, useStoreSelector } from '../lib/store'
import type { Source } from '../lib/types'
import { Avatar } from './Avatar'
import { Kbd } from './Kbd'
import type { ThemePref } from '../context'

function SourceSection({ source, go }: { source: Source; go: (url: string) => void }) {
  const app = useApp()
  const route = useRoute()
  const { name, kind } = source
  const chats = useStoreSelector((s) => s.data[name]?.chats ?? null)
  const contacts = useStoreSelector((s) => s.data[name]?.contacts ?? null)
  const accounts = useStoreSelector((s) => s.data[name]?.accounts ?? null)
  const transactions = useStoreSelector((s) => s.data[name]?.transactions ?? null)

  const base = `/s/${encodeURIComponent(name)}`
  const current = routeSource(route) === name
  const isActive = (view: string) => {
    if (!current) return false
    if (view === 'chats') return route.view === 'chats' || route.view === 'chat'
    return route.view === view
  }

  const favorites = app.favorites[name]
  const favChats = (kind === 'chat' ? favorites?.chats ?? [] : [])
    .map((id) => chats?.find((c) => c.id === id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c))
  const favAccounts = (kind === 'ledger' ? favorites?.accounts ?? [] : [])
    .map((id) => accounts?.find((a) => a.id === id))
    .filter((a): a is NonNullable<typeof a> => Boolean(a))

  // Favorites need their lists, also for a source that was not opened yet.
  const hasFavorites = Boolean(kind === 'chat' ? favorites?.chats.length : favorites?.accounts.length)
  useEffect(() => {
    if (hasFavorites) ensureSource(name)
  }, [hasFavorites, name])

  const link = (view: string, icon: Parameters<typeof Icon>[0]['name'], label: string, count?: number) => (
    <button className={`side-item side-link${isActive(view) ? ' active' : ''}`} onClick={() => go(`${base}/${view}`)}>
      <Icon name={icon} size={14} />
      <span className="side-label">{label}</span>
      {count !== undefined && <span className="side-count">{count}</span>}
    </button>
  )

  return (
    <div className="side-section">
      <div className="side-heading">{name}</div>
      {kind === 'chat' ? (
        <>
          {link('chats', 'messageSquare', 'All chats', chats?.length)}
          {link('contacts', 'users', 'Contacts', contacts?.length)}
          {link('media', 'image', 'Media')}
        </>
      ) : (
        <>
          {link('accounts', 'landmark', 'Accounts', accounts?.length)}
          {link('transactions', 'receipt', 'Transactions', transactions?.length)}
        </>
      )}
      {favChats.map((c) => (
        <div key={c.id} className="side-fav-wrap">
          <button
            className={`side-item side-link side-fav${current && route.view === 'chat' && route.chatId === c.id ? ' active' : ''}`}
            onClick={() => go(`${base}/chats/${encodeURIComponent(c.id)}`)}
            title={c.name || c.id}
          >
            <Avatar name={c.name || c.id} id={c.id} size={16} group={c.is_group} />
            <span className="side-label" dir="auto">
              {c.name || c.id}
            </span>
          </button>
          <button
            className="side-unfav"
            aria-label={`Remove ${c.name || c.id} from favorites`}
            onClick={() => app.toggleFavorite(name, 'chat', c.id)}
            title="Remove from favorites"
          >
            <Icon name="star" size={12} />
          </button>
        </div>
      ))}
      {favAccounts.map((a) => (
        <div key={a.id} className="side-fav-wrap">
          <button
            className={`side-item side-link side-fav${current && route.view === 'accounts' && route.accountId === a.id ? ' active' : ''}`}
            onClick={() => go(`${base}/accounts/${encodeURIComponent(a.id)}`)}
            title={`${a.institution} · ${a.id}`}
          >
            <Icon name="wallet" size={14} />
            <span className="side-label" dir="auto">
              {a.institution} · {a.currency}
            </span>
          </button>
          <button
            className="side-unfav"
            aria-label={`Remove ${a.institution} from favorites`}
            onClick={() => app.toggleFavorite(name, 'account', a.id)}
            title="Remove from favorites"
          >
            <Icon name="star" size={12} />
          </button>
        </div>
      ))}
    </div>
  )
}

export function Sidebar({
  mobileOpen = false,
  onNavigate,
  onClose,
}: {
  mobileOpen?: boolean
  onNavigate?: () => void
  onClose?: () => void
} = {}) {
  const app = useApp()
  const route = useRoute()
  const sources = useStoreSelector((s) => s.sources)
  const sourcesLoaded = useStoreSelector((s) => s.sourcesLoaded)
  const activeSourceName = routeSource(route)
  const activeSource = activeSourceName ? sources.find((s) => s.name === activeSourceName) ?? null : null

  const go = (url: string) => {
    onNavigate?.()
    if (routeToUrl(route) === url && !('messageId' in route && route.messageId)) return
    navigate(url)
  }

  const searchActive = route.view === 'search'
  const isSettings = route.view === 'mcp-settings'
  const lastAppRoute = useRef<string | null>(null)
  const appUrl = route.view === 'root' || isSettings ? null : routeToUrl(route)

  useEffect(() => {
    if (appUrl) lastAppRoute.current = appUrl
  }, [appUrl])

  const backToApp = () => {
    onNavigate?.()
    const fallback = sources[0] ? defaultUrlForSource(sources[0]) : '/'
    navigate(lastAppRoute.current ?? fallback)
  }

  return (
    <aside className={`sidebar${mobileOpen ? ' open' : ''}`} aria-label="Sidebar">
      <button className="icon-btn sidebar-close" aria-label="Close navigation" onClick={onClose}>
        <Icon name="x" size={16} />
      </button>
      <div className="sidebar-top">
        {isSettings ? (
          <button className="side-back" onClick={backToApp}>
            <Icon name="chevronLeft" size={14} />
            <span className="side-label">Back to app</span>
          </button>
        ) : (
          <>
            <div className="ws-brand">
              <span className="ws-logo" aria-hidden="true">
                im
              </span>
              <span className="ws-name">itsmine</span>
            </div>

            <Tooltip shortcut="/">
              <TooltipTrigger
                className={`side-item side-search${searchActive ? ' active' : ''}`}
                onClick={() => {
                  if (activeSource) {
                    onNavigate?.()
                    navigate(`/s/${encodeURIComponent(activeSource.name)}/search`)
                  }
                }}
                aria-label="Search"
              >
                <Icon name="search" size={14} />
                <span className="side-label">Search</span>
                <Kbd keys="/" />
              </TooltipTrigger>
              <TooltipContent side="right">
                Search messages
                <TooltipShortcut />
              </TooltipContent>
            </Tooltip>
          </>
        )}
      </div>

      <nav className="sidebar-scroll" aria-label="Views">
        {isSettings ? (
          <div className="side-section side-section-first">
            <div className="side-heading">Settings</div>
            <button className="side-item side-link active" onClick={() => go('/settings/mcp')}>
              <Icon name="plug" size={14} />
              <span className="side-label">MCP settings</span>
            </button>
          </div>
        ) : (
          <>
            {sources.map((s) => (
              <SourceSection key={s.name} source={s} go={go} />
            ))}

            {sourcesLoaded && sources.length === 0 && (
              <div className="side-empty">No sources configured yet.</div>
            )}

            <div className="side-settings-entry">
              <button className="side-item side-link" onClick={() => go('/settings/mcp')}>
                <Icon name="plug" size={14} />
                <span className="side-label">MCP settings</span>
              </button>
            </div>
          </>
        )}
      </nav>

      <div className="sidebar-footer">
        <Menu>
          <MenuTrigger className="icon-btn" aria-label="Change theme">
            <Icon name={app.effectiveTheme === 'dark' ? 'moon' : 'sun'} size={15} />
          </MenuTrigger>
          <MenuContent side="top" align="start" sideOffset={6} className="menu">
            <MenuRadioGroup
              value={app.theme}
              onValueChange={(v) => app.setTheme(v as ThemePref)}
            >
              <MenuGroupLabel>Theme</MenuGroupLabel>
              {(['dark', 'light', 'system'] as ThemePref[]).map((t) => (
                <MenuRadioItem key={t} value={t} label={t[0]!.toUpperCase() + t.slice(1)}>
                  <MenuItemIndicator keepMounted>
                    <Icon name="check" size={14} />
                  </MenuItemIndicator>
                  {t[0]!.toUpperCase() + t.slice(1)}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
        <div className="sidebar-footer-spacer" />
        <Tooltip shortcut="?">
          <TooltipTrigger className="icon-btn" aria-label="Keyboard shortcuts" onClick={() => app.openShortcuts()}>
            <Icon name="keyboard" size={15} />
          </TooltipTrigger>
          <TooltipContent side="top">
            Keyboard shortcuts
            <TooltipShortcut />
            <TooltipArrow />
          </TooltipContent>
        </Tooltip>
        <Tooltip shortcut="mod+k">
          <TooltipTrigger className="icon-btn" aria-label="Command menu" onClick={() => app.openCommand(null)}>
            <Icon name="command" size={15} />
          </TooltipTrigger>
          <TooltipContent side="top">
            Command menu
            <TooltipShortcut />
            <TooltipArrow />
          </TooltipContent>
        </Tooltip>
        <button className="icon-btn" aria-label="Sign out" title="Sign out" onClick={() => void signOut()}>
          <Icon name="logOut" size={15} />
        </button>
      </div>
    </aside>
  )
}

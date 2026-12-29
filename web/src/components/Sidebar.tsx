import { Menu, MenuContent, MenuGroup, MenuGroupLabel, MenuItem, MenuItemIcon, MenuItemIndicator, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger } from '@ui-sdk/react/menu'
import { Tooltip, TooltipContent, TooltipShortcut, TooltipTrigger, TooltipArrow } from '@ui-sdk/react/tooltip'
import { useApp } from '../context'
import { Icon } from '../icons'
import { navigate, routeToUrl, useRoute } from '../lib/router'
import { useStoreSelector } from '../lib/store'
import { Avatar } from './Avatar'
import { Kbd } from './Kbd'
import type { ThemePref } from '../context'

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
  const activeSourceName = route.view === 'root' ? null : route.source
  const sources = useStoreSelector((s) => s.sources)
  const sourcesLoaded = useStoreSelector((s) => s.sourcesLoaded)
  const chats = useStoreSelector((s) => (activeSourceName ? s.data[activeSourceName]?.chats ?? null : null))
  const contacts = useStoreSelector((s) => (activeSourceName ? s.data[activeSourceName]?.contacts ?? null : null))
  const accounts = useStoreSelector((s) => (activeSourceName ? s.data[activeSourceName]?.accounts ?? null : null))
  const transactions = useStoreSelector((s) => (activeSourceName ? s.data[activeSourceName]?.transactions ?? null : null))
  const activeSource = sources.find((s) => s.name === activeSourceName) ?? null
  const kind = activeSource?.kind ?? null

  const go = (url: string) => {
    onNavigate?.()
    if (routeToUrl(route) === url && !('messageId' in route && route.messageId)) return
    navigate(url)
  }

  const isActive = (view: string) => {
    if (route.view === 'root') return false
    if (view === 'chats') return route.view === 'chats' || route.view === 'chat'
    return route.view === view
  }

  const favorites = activeSourceName ? app.favorites[activeSourceName] : undefined
  const favChats = (favorites?.chats ?? [])
    .map((id) => chats?.find((c) => c.id === id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c))
  const favAccounts = (favorites?.accounts ?? [])
    .map((id) => accounts?.find((a) => a.id === id))
    .filter((a): a is NonNullable<typeof a> => Boolean(a))

  const searchActive = route.view === 'search'

  return (
    <aside className={`sidebar${mobileOpen ? ' open' : ''}`} aria-label="Sidebar">
      <button className="icon-btn sidebar-close" aria-label="Close navigation" onClick={onClose}>
        <Icon name="x" size={16} />
      </button>
      <div className="sidebar-top">
        <Menu
          onAction={(value) => {
            if (value.startsWith('source:')) {
              const name = value.slice('source:'.length)
              const s = sources.find((x) => x.name === name)
              if (s) {
                onNavigate?.()
                navigate(s.kind === 'chat' ? `/s/${encodeURIComponent(s.name)}/chats` : `/s/${encodeURIComponent(s.name)}/transactions`)
              }
            }
          }}
        >
          <MenuTrigger className="ws-trigger" aria-label="Switch workspace or source">
            <span className="ws-logo" aria-hidden="true">
              im
            </span>
            <span className="ws-text">
              <span className="ws-name">itsmine</span>
              <span className="ws-sub">{activeSource ? activeSource.name : sourcesLoaded ? 'No sources' : 'Loading sources'}</span>
            </span>
            <Icon name="chevronsUpDown" size={12} />
          </MenuTrigger>
          <MenuContent side="bottom" align="start" sideOffset={6} className="menu">
            {(['chat', 'ledger'] as const).map((k) => {
              const list = sources.filter((s) => s.kind === k)
              if (!list.length) return null
              return (
                <MenuGroup key={k}>
                  <MenuGroupLabel>{k === 'chat' ? 'Chats' : 'Ledger'}</MenuGroupLabel>
                  {list.map((s) => (
                    <MenuItem key={s.name} value={`source:${s.name}`}>
                      <MenuItemIcon>
                        <Icon name={k === 'chat' ? 'messageSquare' : 'landmark'} size={14} />
                      </MenuItemIcon>
                      <span className="menu-grow">{s.name}</span>
                      {s.name === activeSourceName && (
                        <MenuItemIndicator>
                          <Icon name="check" size={14} />
                        </MenuItemIndicator>
                      )}
                    </MenuItem>
                  ))}
                </MenuGroup>
              )
            })}
            <MenuSeparator />
            <MenuGroup>
              <MenuItem
                value="shortcuts"
                onSelect={() => {
                  app.openShortcuts()
                }}
              >
                <MenuItemIcon>
                  <Icon name="keyboard" size={14} />
                </MenuItemIcon>
                Keyboard shortcuts
                <span className="menu-shortcut">?</span>
              </MenuItem>
            </MenuGroup>
          </MenuContent>
        </Menu>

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
      </div>

      <nav className="sidebar-scroll" aria-label="Views">
        {activeSource && kind === 'chat' && (
          <div className="side-section">
            <div className="side-heading">Workspace</div>
            <button
              className={`side-item side-link${isActive('chats') ? ' active' : ''}`}
              onClick={() => go(`/s/${encodeURIComponent(activeSource.name)}/chats`)}
            >
              <Icon name="messageSquare" size={14} />
              <span className="side-label">All chats</span>
              {chats && <span className="side-count">{chats.length}</span>}
            </button>
            <button
              className={`side-item side-link${isActive('contacts') ? ' active' : ''}`}
              onClick={() => go(`/s/${encodeURIComponent(activeSource.name)}/contacts`)}
            >
              <Icon name="users" size={14} />
              <span className="side-label">Contacts</span>
              {contacts && <span className="side-count">{contacts.length}</span>}
            </button>
            <button
              className={`side-item side-link${isActive('media') ? ' active' : ''}`}
              onClick={() => go(`/s/${encodeURIComponent(activeSource.name)}/media`)}
            >
              <Icon name="image" size={14} />
              <span className="side-label">Media</span>
            </button>
          </div>
        )}
        {activeSource && kind === 'ledger' && (
          <div className="side-section">
            <div className="side-heading">Ledger</div>
            <button
              className={`side-item side-link${isActive('accounts') ? ' active' : ''}`}
              onClick={() => go(`/s/${encodeURIComponent(activeSource.name)}/accounts`)}
            >
              <Icon name="landmark" size={14} />
              <span className="side-label">Accounts</span>
              {accounts && <span className="side-count">{accounts.length}</span>}
            </button>
            <button
              className={`side-item side-link${isActive('transactions') ? ' active' : ''}`}
              onClick={() => go(`/s/${encodeURIComponent(activeSource.name)}/transactions`)}
            >
              <Icon name="receipt" size={14} />
              <span className="side-label">Transactions</span>
              {transactions && <span className="side-count">{transactions.length}</span>}
            </button>
          </div>
        )}

        {activeSource && ((kind === 'chat' && favChats.length > 0) || (kind === 'ledger' && favAccounts.length > 0)) && (
          <div className="side-section">
            <div className="side-heading">Favorites</div>
            {favChats.map((c) => (
              <div key={c.id} className="side-fav-wrap">
                <button
                  className={`side-item side-link side-fav${route.view === 'chat' && route.chatId === c.id ? ' active' : ''}`}
                  onClick={() => go(`/s/${encodeURIComponent(activeSource.name)}/chats/${encodeURIComponent(c.id)}`)}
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
                  onClick={() => app.toggleFavorite(activeSource.name, 'chat', c.id)}
                  title="Remove from favorites"
                >
                  <Icon name="star" size={12} />
                </button>
              </div>
            ))}
            {favAccounts.map((a) => (
              <div key={a.id} className="side-fav-wrap">
                <button
                  className={`side-item side-link side-fav${route.view === 'accounts' && route.accountId === a.id ? ' active' : ''}`}
                  onClick={() => go(`/s/${encodeURIComponent(activeSource.name)}/accounts/${encodeURIComponent(a.id)}`)}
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
                  onClick={() => app.toggleFavorite(activeSource.name, 'account', a.id)}
                  title="Remove from favorites"
                >
                  <Icon name="star" size={12} />
                </button>
              </div>
            ))}
          </div>
        )}

        {sourcesLoaded && sources.length === 0 && (
          <div className="side-empty">No sources configured yet.</div>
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
      </div>
    </aside>
  )
}

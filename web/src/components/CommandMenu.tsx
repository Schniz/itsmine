import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandItemIcon,
  CommandItemText,
  CommandList,
  CommandPage,
  CommandSeparator,
  CommandShortcut,
  createCommandController,
} from '@ui-sdk/react/command'
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../context'
import { getFocus } from '../lib/focus'
import { downloadMedia } from '../lib/media'
import { navigate, routeToUrl, defaultUrlForSource, useRoute, EMPTY_CHAT_FILTER } from '../lib/router'
import { ensureSource, useStoreSelector } from '../lib/store'
import { categoryLabel, EMPTY_FILTERS, type GroupBy } from '../lib/transactions'
import { formatDateString } from '../lib/format'
import { formatMoney } from '../lib/decimal'
import { syncStateLabel } from '../lib/syncControl'
import { triggerSyncNow, useSyncMonitor } from '../lib/syncMonitor'
import { Icon, type IconName } from '../icons'
import type { Account, Chat, Contact, Txn } from '../lib/types'
import { Kbd } from './Kbd'
import { showToast } from './Toast'

function Item({
  value,
  label,
  icon,
  shortcut,
  flag,
  keywords,
  page,
}: {
  value: string
  label: string
  icon?: IconName
  shortcut?: string
  flag?: ReactNode
  keywords?: string[]
  page?: string
}) {
  return (
    <CommandItem value={value} label={label} keywords={keywords} shortcut={shortcut} page={page}>
      {icon && (
        <CommandItemIcon>
          <Icon name={icon} size={14} />
        </CommandItemIcon>
      )}
      <CommandItemText>{label}</CommandItemText>
      {flag}
      {shortcut && <CommandShortcut />}
    </CommandItem>
  )
}

const NO_CHATS: Chat[] = []
const NO_CONTACTS: Contact[] = []
const NO_ACCOUNTS: Account[] = []
const NO_TXNS: Txn[] = []

const CHAT_VIEW_OPTIONS: { page: string; label: string; icon: IconName; view: string }[] = [
  { page: 'go-chats', label: 'All chats', icon: 'messageSquare', view: 'chats' },
  { page: 'go-contacts', label: 'Contacts', icon: 'users', view: 'contacts' },
  { page: 'go-media', label: 'Media gallery', icon: 'image', view: 'media' },
  { page: 'go-search', label: 'Search', icon: 'search', view: 'search' },
]

const LEDGER_VIEW_OPTIONS: { page: string; label: string; icon: IconName; view: string }[] = [
  { page: 'go-accounts', label: 'Accounts', icon: 'landmark', view: 'accounts' },
  { page: 'go-transactions', label: 'Transactions', icon: 'receipt', view: 'transactions' },
]

export function CommandMenu({
  open,
  initialPage,
  sessionKey,
  onClose,
}: {
  open: boolean
  initialPage: string | null
  sessionKey: number
  onClose: () => void
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogBackdrop className="dialog-backdrop cmd-backdrop" />
      <DialogContent className="cmd-dialog" initialFocus="auto">
        <DialogTitle className="sr-only">Command menu</DialogTitle>
        {open && <Palette key={sessionKey} initialPage={initialPage} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function Palette({ initialPage, onClose }: { initialPage: string | null; onClose: () => void }) {
  const app = useApp()
  const route = useRoute()
  const sources = useStoreSelector((s) => s.sources)
  const focus = getFocus()
  const [pages, setPages] = useState<string[]>(initialPage ? [initialPage] : [])
  const [query, setQuery] = useState('')
  const controllerRef = useRef(createCommandController())
  const controller = controllerRef.current

  const sourceName = route.view === 'root' ? sources[0]?.name ?? null : route.source
  const source = sources.find((s) => s.name === sourceName) ?? null
  const sourceKind = source?.kind ?? 'chat'
  const chats = useStoreSelector((s) => (sourceName ? s.data[sourceName]?.chats ?? NO_CHATS : NO_CHATS))
  const contacts = useStoreSelector((s) => (sourceName ? s.data[sourceName]?.contacts ?? NO_CONTACTS : NO_CONTACTS))
  const accounts = useStoreSelector((s) => (sourceName ? s.data[sourceName]?.accounts ?? NO_ACCOUNTS : NO_ACCOUNTS))
  const txns = useStoreSelector((s) => (sourceName ? s.data[sourceName]?.transactions ?? NO_TXNS : NO_TXNS))
  const syncMonitor = useSyncMonitor()
  const syncStatuses = useMemo(() => {
    if (!syncMonitor.supported) return []
    return syncMonitor.statuses.filter((s) => sources.some((src) => src.name === s.source && src.kind === 'ledger'))
  }, [syncMonitor.supported, syncMonitor.statuses, sources])
  const currentPage = pages[pages.length - 1] ?? null

  const done = () => onClose()

  const act = (fn: () => void) => {
    fn()
    done()
  }

  const handleAction = (value: string) => {
    if (value === 'back') {
      controller.pop()
      return
    }
    if (value.startsWith('view:')) {
      const view = value.slice('view:'.length)
      if (sourceName) {
        act(() => navigate(`/s/${encodeURIComponent(sourceName)}/${view}`))
      }
      return
    }
    if (value.startsWith('sync:')) {
      const name = value.slice('sync:'.length)
      if (sources.some((s) => s.name === name && s.kind === 'ledger')) {
        act(() => {
          triggerSyncNow(name).catch((err) => showToast('Sync failed', (err as Error)?.message))
        })
      }
      return
    }
    if (value.startsWith('switch:')) {
      const name = value.slice('switch:'.length)
      const s = sources.find((x) => x.name === name)
      if (s) act(() => {
        ensureSource(s.name)
        navigate(defaultUrlForSource(s))
      })
      return
    }
    if (value.startsWith('theme:')) {
      const t = value.slice('theme:'.length) as 'dark' | 'light' | 'system'
      act(() => app.setTheme(t))
      return
    }
    if (value.startsWith('group:')) {
      const g = value.slice('group:'.length) as GroupBy
      if (route.view === 'transactions') {
        act(() => navigate(routeToUrl({ ...route, group: g }), { replace: true }))
      }
      return
    }
    if (value.startsWith('open-chat:')) {
      const id = value.slice('open-chat:'.length)
      if (sourceName) act(() => navigate(`/s/${encodeURIComponent(sourceName)}/chats/${encodeURIComponent(id)}`))
      return
    }
    if (value.startsWith('open-contact:')) {
      const id = value.slice('open-contact:'.length)
      if (sourceName)
        act(() => navigate(`/s/${encodeURIComponent(sourceName)}/contacts/${encodeURIComponent(id)}`, { openedFrom: null }))
      return
    }
    if (value.startsWith('open-account:')) {
      const id = value.slice('open-account:'.length)
      if (sourceName) act(() => navigate(`/s/${encodeURIComponent(sourceName)}/accounts/${encodeURIComponent(id)}`))
      return
    }
    if (value.startsWith('open-txn:')) {
      const key = value.slice('open-txn:'.length)
      if (sourceName) act(() => navigate(`/s/${encodeURIComponent(sourceName)}/transactions/${encodeURIComponent(key)}`))
      return
    }
    if (value === 'density:compact') {
      act(() => app.setDisplay({ density: 'compact' }))
      return
    }
    if (value === 'density:comfortable') {
      act(() => app.setDisplay({ density: 'comfortable' }))
      return
    }
    if (value === 'previews:toggle') {
      act(() => app.setDisplay({ previews: !app.display.previews }))
      return
    }
    if (value === 'chatgroup:recency' || value === 'chatgroup:none') {
      act(() => app.setDisplay({ chatGroup: value.endsWith('recency') ? 'recency' : 'none' }))
      return
    }
    if (value === 'nav-shortcuts') {
      act(() => app.openShortcuts())
      return
    }
    if (value === 'search-messages') {
      const q = query.trim()
      if (sourceName && sourceKind === 'chat') {
        act(() => navigate(`/s/${encodeURIComponent(sourceName)}/search${q ? '?q=' + encodeURIComponent(q) : ''}`))
      }
      return
    }
    if (value === 'clear-filters') {
      if (route.view === 'transactions') act(() => navigate(routeToUrl({ ...route, filters: EMPTY_FILTERS }), { replace: true }))
      else if (route.view === 'chat') act(() => navigate(routeToUrl({ ...route, filter: EMPTY_CHAT_FILTER }), { replace: true }))
      return
    }
    if (!focus.item || !sourceName) return
    const item = focus.item
    switch (value) {
      case 'msg:open':
        if (item.kind === 'message')
          act(() =>
            navigate(
              routeToUrl({ view: 'chat', source: item.source, chatId: item.chatId, messageId: item.id, filter: EMPTY_CHAT_FILTER, jump: null }),
              { openedFrom: item.id }
            )
          )
        break
      case 'msg:inspect-target':
        if (item.kind === 'message' && item.targetId)
          act(() =>
            navigate(
              routeToUrl({ view: 'chat', source: item.source, chatId: item.chatId, messageId: null, filter: EMPTY_CHAT_FILTER, jump: item.targetId })
            )
          )
        break
      case 'msg:jump-chat':
        if (item.kind === 'message') act(() => navigate(`/s/${encodeURIComponent(item.source)}/chats/${encodeURIComponent(item.chatId)}`))
        break
      case 'msg:copy-text':
        if (item.kind === 'message') act(() => app.copyText(item.text, 'Message text'))
        break
      case 'msg:copy-id':
        if (item.kind === 'message') act(() => app.copyId(item.id, 'Message ID'))
        break
      case 'msg:copy-link':
        if (item.kind === 'message' && focus.link) act(() => app.copyLink(focus.link!, 'Message link'))
        break
      case 'msg:download':
        if (item.kind === 'message' && item.hasMedia)
          act(() => downloadMedia(item.source, item.chatId, item.id, item.fileName))
        break
      case 'chat:open':
        if (item.kind === 'chat') act(() => navigate(`/s/${encodeURIComponent(item.source)}/chats/${encodeURIComponent(item.id)}`))
        break
      case 'chat:copy-id':
        if (item.kind === 'chat') act(() => app.copyId(item.id, 'Chat ID'))
        break
      case 'chat:copy-link':
        if (item.kind === 'chat') act(() => app.copyLink(`/s/${encodeURIComponent(item.source)}/chats/${encodeURIComponent(item.id)}`, 'Chat link'))
        break
      case 'chat:fav':
        if (item.kind === 'chat') act(() => app.toggleFavorite(item.source, 'chat', item.id))
        break
      case 'contact:open':
        if (item.kind === 'contact')
          act(() => navigate(`/s/${encodeURIComponent(item.source)}/contacts/${encodeURIComponent(item.id)}`))
        break
      case 'contact:copy-id':
        if (item.kind === 'contact') act(() => app.copyId(item.id, 'Contact ID'))
        break
      case 'contact:copy-link':
        if (item.kind === 'contact')
          act(() => app.copyLink(`/s/${encodeURIComponent(item.source)}/contacts/${encodeURIComponent(item.id)}`, 'Contact link'))
        break
      case 'txn:open':
        if (item.kind === 'txn')
          act(() => navigate(`/s/${encodeURIComponent(item.source)}/transactions/${encodeURIComponent(item.key)}`))
        break
      case 'txn:copy-key':
        if (item.kind === 'txn') act(() => app.copyId(item.key, 'Transaction key'))
        break
      case 'txn:copy-link':
        if (item.kind === 'txn')
          act(() => app.copyLink(`/s/${encodeURIComponent(item.source)}/transactions/${encodeURIComponent(item.key)}`, 'Transaction link'))
        break
      case 'txn:filter-category':
        if (item.kind === 'txn')
          act(() =>
            navigate(
              routeToUrl({
                view: 'transactions',
                source: item.source,
                key: null,
                filters: { ...EMPTY_FILTERS, category: [item.category === '' ? '__uncategorized__' : item.category] },
                group: 'month',
              })
            )
          )
        break
      case 'txn:filter-account':
        if (item.kind === 'txn')
          act(() =>
            navigate(
              routeToUrl({
                view: 'transactions',
                source: item.source,
                key: null,
                filters: { ...EMPTY_FILTERS, account: [item.accountId] },
                group: 'month',
              })
            )
          )
        break
      case 'account:open':
        if (item.kind === 'account')
          act(() => navigate(`/s/${encodeURIComponent(item.source)}/accounts/${encodeURIComponent(item.id)}`))
        break
      case 'account:copy-id':
        if (item.kind === 'account') act(() => app.copyId(item.id, 'Account ID'))
        break
      case 'account:copy-link':
        if (item.kind === 'account')
          act(() => app.copyLink(`/s/${encodeURIComponent(item.source)}/accounts/${encodeURIComponent(item.id)}`, 'Account link'))
        break
      case 'account:txns':
        if (item.kind === 'account')
          act(() =>
            navigate(
              routeToUrl({
                view: 'transactions',
                source: item.source,
                key: null,
                filters: { ...EMPTY_FILTERS, account: [item.id] },
                group: 'month',
              })
            )
          )
        break
    }
  }

  const backItem = pages.length > 0 && (
    <CommandItem value="back" label="Go back">
      <CommandItemIcon>
        <Icon name="arrowLeft" size={14} />
      </CommandItemIcon>
      <CommandItemText>Go back</CommandItemText>
      <Kbd keys="escape" />
    </CommandItem>
  )

  const contextual = useMemo(() => {
    const item = focus.item
    if (!item || !sourceName) return null
    switch (item.kind) {
      case 'message': {
        return (
          <CommandGroup>
            <CommandGroupLabel>Message</CommandGroupLabel>
            <Item value="msg:open" label="Open message" icon="messageSquare" />
            {item.targetId && <Item value="msg:inspect-target" label="Jump to replied / target message" icon="cornerDownLeft" />}
            <Item value="msg:copy-id" label="Copy message ID" icon="copy" shortcut="mod+." />
            <Item value="msg:copy-link" label="Copy link to message" icon="link" shortcut="mod+shift+," />
            <Item value="msg:copy-text" label="Copy message text" icon="copy" />
            {item.hasMedia && <Item value="msg:download" label="Download media" icon="download" />}
            <Item value="msg:jump-chat" label="Go to chat" icon="arrowRight" />
          </CommandGroup>
        )
      }
      case 'chat':
        return (
          <CommandGroup>
            <CommandGroupLabel>Chat</CommandGroupLabel>
            <Item value="chat:open" label="Open chat" icon="messageSquare" />
            <Item value="chat:copy-id" label="Copy chat ID" icon="copy" shortcut="mod+." />
            <Item value="chat:copy-link" label="Copy link to chat" icon="link" shortcut="mod+shift+," />
            <Item
              value="chat:fav"
              label={app.isFavorite(item.source, 'chat', item.id) ? 'Remove from favorites' : 'Add to favorites'}
              icon="star"
            />
          </CommandGroup>
        )
      case 'contact':
        return (
          <CommandGroup>
            <CommandGroupLabel>Contact</CommandGroupLabel>
            <Item value="contact:open" label="Open contact" icon="user" />
            <Item value="contact:copy-id" label="Copy contact ID" icon="copy" shortcut="mod+." />
            <Item value="contact:copy-link" label="Copy link to contact" icon="link" shortcut="mod+shift+," />
          </CommandGroup>
        )
      case 'txn':
        return (
          <CommandGroup>
            <CommandGroupLabel>Transaction</CommandGroupLabel>
            <Item value="txn:open" label="Open transaction" icon="receipt" />
            <Item value="txn:copy-key" label="Copy transaction key" icon="copy" shortcut="mod+." />
            <Item value="txn:copy-link" label="Copy link to transaction" icon="link" shortcut="mod+shift+," />
            <Item
              value="txn:filter-category"
              label={`Filter by category: ${item.category ? item.category : 'Uncategorized'}`}
              icon="filter"
            />
            <Item value="txn:filter-account" label={`Filter by account: ${item.accountId}`} icon="filter" />
          </CommandGroup>
        )
      case 'account':
        return (
          <CommandGroup>
            <CommandGroupLabel>Account</CommandGroupLabel>
            <Item value="account:open" label="Open account" icon="landmark" />
            <Item value="account:copy-id" label="Copy account ID" icon="copy" shortcut="mod+." />
            <Item value="account:copy-link" label="Copy link to account" icon="link" shortcut="mod+shift+," />
            <Item value="account:txns" label="View transactions for this account" icon="receipt" />
          </CommandGroup>
        )
    }
  }, [focus, sourceName, app])

  const q = query.trim()
  const hasFilters = route.view === 'transactions' && route.filters && (route.filters.q || route.filters.category.length || route.filters.account.length || route.filters.status.length || route.filters.kind.length || route.filters.institution.length || route.filters.currency.length || route.filters.from || route.filters.to)

  return (
    <Command
      controller={controller}
      pages={pages}
      onPagesChange={setPages}
      query={query}
      onQueryChange={setQuery}
      onAction={handleAction}
      filter="fuzzy"
      loop
    >
      <div className="cmd-input-row">
        <Icon name="search" size={15} />
        <CommandInput aria-label="Command menu" placeholder={currentPage ? 'Search…' : 'Type a command or search…'} />
        <Kbd keys="escape" />
      </div>
      <CommandEmpty>No results found.</CommandEmpty>
      <CommandList className="cmd-list">
        <CommandPage>
          {contextual}
          {contextual && <CommandSeparator />}
          <CommandGroup>
            <CommandGroupLabel>Navigate</CommandGroupLabel>
            <Item value="nav-go-to" label="Go to…" icon="arrowRight" page="go-to" />
            <Item value="nav-switch" label="Switch source…" icon="layers" page="switch-source" />
            {sourceKind === 'chat' && chats.length > 0 && (
              <Item value="nav-open-chat" label="Open chat…" icon="messageSquare" page="open-chat" />
            )}
            {sourceKind === 'chat' && contacts.length > 0 && (
              <Item value="nav-open-contact" label="Open contact…" icon="user" page="open-contact" />
            )}
            {sourceKind === 'ledger' && accounts.length > 0 && (
              <Item value="nav-open-account" label="Open account…" icon="landmark" page="open-account" />
            )}
            {sourceKind === 'ledger' && txns.length > 0 && (
              <Item value="nav-open-txn" label="Open transaction…" icon="receipt" page="open-transaction" />
            )}
          </CommandGroup>
          {syncStatuses.length > 0 && (
            <>
              <CommandSeparator />
              <CommandGroup>
                <CommandGroupLabel>Bank sync</CommandGroupLabel>
                {syncStatuses.map((s) => (
                  <Item
                    key={s.source}
                    value={`sync:${s.source}`}
                    label={`Sync now: ${s.source}`}
                    icon="refresh"
                    keywords={['sync', 'bank', s.source]}
                    flag={<span className="cmd-meta">{syncStateLabel(s.state)}</span>}
                  />
                ))}
              </CommandGroup>
            </>
          )}
          <CommandSeparator />
          <CommandGroup>
            <CommandGroupLabel>Preferences</CommandGroupLabel>
            <Item value="nav-theme" label="Change theme…" icon="sun" page="theme" />
            <Item value="nav-display" label="Display options…" icon="sliders" page="display" />
            <Item value="nav-shortcuts" label="Keyboard shortcuts" icon="keyboard" flag={<Kbd keys="?" />} />
          </CommandGroup>
          {hasFilters && (
            <>
              <CommandSeparator />
              <CommandGroup>
                <Item value="clear-filters" label="Clear all filters" icon="x" />
              </CommandGroup>
            </>
          )}
          {q && sourceKind === 'chat' && sourceName && (
            <>
              <CommandSeparator />
              <CommandGroup>
                <CommandGroupLabel>Search</CommandGroupLabel>
                <Item value="search-messages" label={`Search messages for “${q}”`} icon="search" />
              </CommandGroup>
            </>
          )}
        </CommandPage>

        <CommandPage value="go-to">
          <CommandGroup>
            <CommandGroupLabel>Go to</CommandGroupLabel>
            {(sourceKind === 'chat' ? CHAT_VIEW_OPTIONS : LEDGER_VIEW_OPTIONS).map((v) => (
              <Item key={v.page} value={`view:${v.view}`} label={v.label} icon={v.icon} />
            ))}
          </CommandGroup>
          {backItem}
        </CommandPage>

        <CommandPage value="switch-source">
          <CommandGroup>
            <CommandGroupLabel>Sources</CommandGroupLabel>
            {sources.map((s) => (
              <Item
                key={s.name}
                value={`switch:${s.name}`}
                label={s.name}
                icon={s.kind === 'chat' ? 'messageSquare' : 'landmark'}
                flag={<span className="cmd-meta">{s.kind}</span>}
              />
            ))}
          </CommandGroup>
          {backItem}
        </CommandPage>

        <CommandPage value="theme">
          <CommandGroup>
            <CommandGroupLabel>Theme</CommandGroupLabel>
            <Item value="theme:dark" label="Dark" icon="moon" />
            <Item value="theme:light" label="Light" icon="sun" />
            <Item value="theme:system" label="System" icon="sliders" />
          </CommandGroup>
          {backItem}
        </CommandPage>

        <CommandPage value="display">
          <CommandGroup>
            <CommandGroupLabel>Density</CommandGroupLabel>
            <Item value="density:comfortable" label="Comfortable" icon="list" />
            <Item value="density:compact" label="Compact" icon="list" />
          </CommandGroup>
          <CommandGroup>
            <CommandGroupLabel>Chats</CommandGroupLabel>
            <Item value="chatgroup:recency" label="Group chats by recency" icon="clock" />
            <Item value="chatgroup:none" label="No chat grouping" icon="list" />
            <Item
              value="previews:toggle"
              label={app.display.previews ? 'Hide message previews' : 'Show message previews'}
              icon="eye"
            />
          </CommandGroup>
          {route.view === 'transactions' && (
            <CommandGroup>
              <CommandGroupLabel>Group transactions</CommandGroupLabel>
              <Item value="group:month" label="By month" icon="clock" />
              <Item value="group:account" label="By account" icon="creditCard" />
              <Item value="group:category" label="By category" icon="tag" />
              <Item value="group:none" label="No grouping" icon="list" />
            </CommandGroup>
          )}
          {backItem}
        </CommandPage>

        <CommandPage value="open-chat">
          <CommandGroup>
            <CommandGroupLabel>Chats</CommandGroupLabel>
            {chats.slice(0, 400).map((c) => (
              <Item
                key={c.id}
                value={`open-chat:${c.id}`}
                label={c.name || c.id}
                icon={c.is_group ? 'users' : 'messageSquare'}
                keywords={[c.id]}
                flag={<span className="cmd-meta">{c.message_count}</span>}
              />
            ))}
          </CommandGroup>
          {backItem}
        </CommandPage>

        <CommandPage value="open-contact">
          <CommandGroup>
            <CommandGroupLabel>Contacts</CommandGroupLabel>
            {contacts.slice(0, 400).map((c) => (
              <Item
                key={c.id}
                value={`open-contact:${c.id}`}
                label={c.name || c.push_name || c.id}
                icon="user"
                keywords={[c.id, c.push_name]}
              />
            ))}
          </CommandGroup>
          {backItem}
        </CommandPage>

        <CommandPage value="open-account">
          <CommandGroup>
            <CommandGroupLabel>Accounts</CommandGroupLabel>
            {accounts.map((a) => (
              <Item
                key={a.id}
                value={`open-account:${a.id}`}
                label={`${a.institution} · ${a.id}`}
                icon="landmark"
                keywords={[a.id, a.currency]}
                flag={<span className="cmd-meta">{a.currency}</span>}
              />
            ))}
          </CommandGroup>
          {backItem}
        </CommandPage>

        <CommandPage value="open-transaction">
          <CommandGroup>
            <CommandGroupLabel>Transactions</CommandGroupLabel>
            {txns.slice(0, 200).map((t) => (
              <Item
                key={t.key}
                value={`open-txn:${t.key}`}
                label={`${t.description || '(no description)'} · ${formatDateString(t.date)} · ${formatMoney(t.amount, t.currency)}`}
                icon="receipt"
                keywords={[t.key, t.category, t.memo, t.institution, categoryLabel(t.category)]}
                flag={<span className="cmd-meta">{t.category || 'Uncategorized'}</span>}
              />
            ))}
          </CommandGroup>
          {backItem}
        </CommandPage>
      </CommandList>
    </Command>
  )
}

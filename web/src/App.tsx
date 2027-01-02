import { Resizable, ResizableHandle, ResizablePanel, createResizableController, resizableStorageKey } from '@ui-sdk/react/resizable'
import { useShortcut } from '@ui-sdk/react/shortcuts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppContext, findRowEl, type AppContextValue, type DisplayOptions, type Favorites, type LightboxState, type PeekPayload, type ThemePref } from './context'
import { Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import { CommandMenu } from './components/CommandMenu'
import { ShortcutsHelp } from './components/ShortcutsHelp'
import { PeekCard } from './components/PeekCard'
import { Lightbox } from './components/Lightbox'
import { CodePrompt } from './components/CodePrompt'
import { ToastHost, showToast } from './components/Toast'
import { EmptyState } from './components/Empty'
import { ChatsView } from './views/ChatsView'
import { ChatView } from './views/ChatView'
import { ContactsView } from './views/ContactsView'
import { MediaView } from './views/MediaView'
import { SearchView } from './views/SearchView'
import { AccountsView } from './views/AccountsView'
import { TransactionsView } from './views/TransactionsView'
import { McpSettingsView } from './views/McpSettingsView'
import { useIsPhone, useNow } from './lib/hooks'
import { getFocus } from './lib/focus'
import { openFocusedNow } from './lib/chords'
import { defaultUrlForSource, navigate, parseRoute, routeSource, routeToUrl, useLocation } from './lib/router'
import { ensureSource, initStore, useStoreSelector } from './lib/store'
import { initSyncMonitor } from './lib/syncMonitor'

const THEME_KEY = 'itsmine.theme'
const SIDEBAR_KEY = 'itsmine.sidebar'
const FAV_KEY = 'itsmine.favorites'
const DISPLAY_KEY = 'itsmine.display'
const SHELL_AUTOSAVE_ID = 'itsmine-shell'
const SHELL_IDS = 'sidebar,main'

function hasSavedShellLayout(): boolean {
  try {
    const raw = localStorage.getItem(resizableStorageKey(SHELL_AUTOSAVE_ID))
    if (!raw) return false
    const saved = JSON.parse(raw) as Record<string, unknown>
    return Boolean(saved && typeof saved === 'object' && Array.isArray(saved[SHELL_IDS]))
  } catch {
    return false
  }
}

function loadTheme(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY)
    if (v === 'dark' || v === 'light' || v === 'system') return v
  } catch {
    /* ignore */
  }
  return 'dark'
}

function loadSidebar(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === '1'
  } catch {
    return false
  }
}

function loadFavorites(): Favorites {
  try {
    const raw = localStorage.getItem(FAV_KEY)
    if (!raw) return {}
    const v = JSON.parse(raw)
    if (v && typeof v === 'object') {
      const out: Favorites = {}
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        const item = val as { chats?: unknown; accounts?: unknown }
        out[k] = {
          chats: Array.isArray(item?.chats) ? item.chats.filter((x): x is string => typeof x === 'string') : [],
          accounts: Array.isArray(item?.accounts) ? item.accounts.filter((x): x is string => typeof x === 'string') : [],
        }
      }
      return out
    }
  } catch {
    /* ignore */
  }
  return {}
}

function loadDisplay(): DisplayOptions {
  const defaults: DisplayOptions = { density: 'comfortable', chatGroup: 'recency', previews: true }
  try {
    const raw = localStorage.getItem(DISPLAY_KEY)
    if (!raw) return defaults
    const v = JSON.parse(raw) as Partial<DisplayOptions>
    return {
      density: v.density === 'compact' ? 'compact' : 'comfortable',
      chatGroup: v.chatGroup === 'none' ? 'none' : 'recency',
      previews: v.previews !== false,
    }
  } catch {
    return defaults
  }
}

function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      return navigator.clipboard.writeText(text).then(
        () => true,
        () => fallbackCopy(text)
      )
    }
  } catch {
    /* fall through */
  }
  return Promise.resolve(fallbackCopy(text))
}

function fallbackCopy(text: string): boolean {
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    return ok
  } catch {
    return false
  }
}

function commandPagesForSource(kind: 'chat' | 'ledger' | null): string[] {
  return kind === 'chat' ? ['chats', 'contacts', 'media', 'search'] : ['accounts', 'transactions']
}

export default function App() {
  const sources = useStoreSelector((s) => s.sources)
  const sourcesLoaded = useStoreSelector((s) => s.sourcesLoaded)
  const loc = useLocation()
  const route = useMemo(() => parseRoute(loc.pathname, loc.search), [loc.pathname, loc.search])
  const now = useNow(30000)

  const [theme, setThemeState] = useState<ThemePref>(() => loadTheme())
  const [systemLight, setSystemLight] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: light)').matches : false
  )
  const [sidebarCollapsed, setSidebarCollapsedState] = useState<boolean>(() => loadSidebar())
  const [favorites, setFavorites] = useState<Favorites>(() => loadFavorites())
  const [display, setDisplayState] = useState<DisplayOptions>(() => loadDisplay())
  const [peek, setPeek] = useState<PeekPayload | null>(null)
  const [lightbox, setLightbox] = useState<LightboxState | null>(null)
  const [command, setCommand] = useState<{ open: boolean; page: string | null; sessionKey: number }>({
    open: false,
    page: null,
    sessionKey: 0,
  })
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [sidebarController] = useState(() => createResizableController())
  const isPhone = useIsPhone()
  const redirectedRef = useRef(false)
  const routeKey = loc.pathname + loc.search

  // Keep the legacy itsmine.sidebar preference and the resizable shell in sync.
  useEffect(() => {
    if (isPhone) return
    const prefCollapsed = loadSidebar()
    let raf = 0
    let tries = 0
    const check = () => {
      const layout = sidebarController.getLayout()
      if (layout.length < 2) {
        if (tries++ < 30) raf = requestAnimationFrame(check)
        return
      }
      if (prefCollapsed && !hasSavedShellLayout() && !sidebarController.isCollapsed('sidebar')) {
        sidebarController.collapse('sidebar')
      }
      const collapsed = sidebarController.isCollapsed('sidebar')
      setSidebarCollapsedState((prev) => (prev === collapsed ? prev : collapsed))
    }
    raf = requestAnimationFrame(check)
    return () => cancelAnimationFrame(raf)
  }, [isPhone, sidebarController])

  // The sidebar is a drawer on phones. Close it whenever navigation happens or Escape is pressed.
  useEffect(() => {
    setDrawerOpen(false)
  }, [routeKey])
  useEffect(() => {
    if (!drawerOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawerOpen])

  const effectiveTheme: 'dark' | 'light' = theme === 'system' ? (systemLight ? 'light' : 'dark') : theme

  // iOS Safari does not shrink dvh for the keyboard: only visualViewport changes. Publish its
  // height and offset so dialogs/popovers can sit at the top above the keyboard.
  useEffect(() => {
    const vv = window.visualViewport
    const root = document.documentElement
    const update = () => {
      const height = vv ? vv.height : window.innerHeight
      const top = vv ? vv.offsetTop : 0
      root.style.setProperty('--app-vvh', `${Math.round(height)}px`)
      root.style.setProperty('--app-vv-top', `${Math.round(top)}px`)
    }
    let focusTimer = 0
    const later = () => {
      update()
      window.clearTimeout(focusTimer)
      focusTimer = window.setTimeout(update, 300)
    }
    update()
    vv?.addEventListener('resize', update)
    vv?.addEventListener('scroll', update)
    window.addEventListener('resize', update)
    window.addEventListener('orientationchange', update)
    document.addEventListener('focusin', later)
    document.addEventListener('focusout', later)
    return () => {
      window.clearTimeout(focusTimer)
      vv?.removeEventListener('resize', update)
      vv?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
      window.removeEventListener('orientationchange', update)
      document.removeEventListener('focusin', later)
      document.removeEventListener('focusout', later)
    }
  }, [])

  useEffect(() => {
    initStore()
  }, [])

  useEffect(() => {
    initSyncMonitor()
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', effectiveTheme)
  }, [effectiveTheme])

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    const onChange = () => setSystemLight(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(THEME_KEY, theme)
    } catch {
      /* ignore */
    }
  }, [theme])

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, sidebarCollapsed ? '1' : '0')
    } catch {
      /* ignore */
    }
  }, [sidebarCollapsed])

  useEffect(() => {
    try {
      localStorage.setItem(FAV_KEY, JSON.stringify(favorites))
    } catch {
      /* ignore */
    }
  }, [favorites])

  useEffect(() => {
    try {
      localStorage.setItem(DISPLAY_KEY, JSON.stringify(display))
    } catch {
      /* ignore */
    }
  }, [display])

  const setTheme = useCallback((t: ThemePref) => setThemeState(t), [])
  const setSidebarCollapsed = useCallback((v: boolean) => setSidebarCollapsedState(v), [])
  const toggleSidebar = useCallback(() => {
    if (isPhone) {
      setDrawerOpen((v) => !v)
      return
    }
    if (sidebarController.getLayout().length < 2) {
      setSidebarCollapsedState((v) => !v)
      return
    }
    if (sidebarController.isCollapsed('sidebar')) sidebarController.expand('sidebar')
    else sidebarController.collapse('sidebar')
  }, [isPhone, sidebarController])
  const onShellLayoutChange = useCallback((layout: number[]) => {
    if (layout.length < 2) return
    const collapsed = layout[0]! <= 0.01
    setSidebarCollapsedState((prev) => (prev === collapsed ? prev : collapsed))
  }, [])
  const setDisplay = useCallback((patch: Partial<DisplayOptions>) => setDisplayState((d) => ({ ...d, ...patch })), [])

  const toggleFavorite = useCallback((source: string, kind: 'chat' | 'account', id: string) => {
    setFavorites((prev) => {
      const cur = prev[source] ?? { chats: [], accounts: [] }
      const list = kind === 'chat' ? cur.chats : cur.accounts
      const has = list.includes(id)
      const nextList = has ? list.filter((x) => x !== id) : [id, ...list]
      return {
        ...prev,
        [source]: kind === 'chat' ? { ...cur, chats: nextList } : { ...cur, accounts: nextList },
      }
    })
  }, [])

  const isFavorite = useCallback(
    (source: string, kind: 'chat' | 'account', id: string) => {
      const cur = favorites[source]
      if (!cur) return false
      return (kind === 'chat' ? cur.chats : cur.accounts).includes(id)
    },
    [favorites]
  )

  const openCommand = useCallback((page?: string | null) => {
    setCommand((c) => ({ open: true, page: page ?? null, sessionKey: c.sessionKey + 1 }))
  }, [])

  const closeCommand = useCallback(() => {
    setCommand((c) => ({ ...c, open: false }))
  }, [])

  const openShortcuts = useCallback(() => setShortcutsOpen(true), [])

  const openLightbox = useCallback((source: string, message: LightboxState['message']) => {
    setLightbox({ source, message })
  }, [])
  const closeLightbox = useCallback(() => setLightbox(null), [])

  const copyText = useCallback((text: string, label = 'Text') => {
    void copyToClipboard(text).then((ok) => {
      if (ok) showToast(`${label} copied`, text.length > 80 ? undefined : text)
      else showToast('Copy failed')
    })
  }, [])

  const copyId = useCallback(
    (id: string, label = 'ID') => {
      copyText(id, label)
    },
    [copyText]
  )

  const copyLink = useCallback(
    (pathOrUrl: string, label = 'Link') => {
      const url = /^https?:\/\//i.test(pathOrUrl) ? pathOrUrl : window.location.origin + pathOrUrl
      copyText(url, label)
    },
    [copyText]
  )

  // Redirect from / to the first source's default view.
  useEffect(() => {
    if (route.view !== 'root') return
    if (!sourcesLoaded) return
    if (!sources.length) return
    if (redirectedRef.current) return
    redirectedRef.current = true
    navigate(defaultUrlForSource(sources[0]!), { replace: true, newKey: true })
  }, [route.view, sourcesLoaded, sources])

  // Make sure the active source's lists are loaded.
  const activeSourceName = routeSource(route)
  useEffect(() => {
    if (activeSourceName) ensureSource(activeSourceName)
  }, [activeSourceName, sourcesLoaded, sources])

  const activeSource = sources.find((s) => s.name === activeSourceName) ?? null
  const sourceKind = activeSource?.kind ?? null

  const go = useCallback(
    (section: string) => {
      if (!activeSourceName) return
      navigate(`/s/${encodeURIComponent(activeSourceName)}/${section}`)
    },
    [activeSourceName]
  )

  // ---------------------------------------------------------------------------
  // Global shortcuts

  useShortcut(
    'mod+k',
    () => openCommand(null),
    { description: 'Open command menu', when: () => !command.open && !shortcutsOpen }
  )
  useShortcut('[', () => toggleSidebar(), { description: 'Toggle sidebar' })
  useShortcut(
    '/',
    () => {
      if (!activeSourceName) return
      if (route.view === 'search') {
        window.dispatchEvent(new Event('itsmine:focus-search'))
      } else {
        navigate(`/s/${encodeURIComponent(activeSourceName)}/search`)
        setTimeout(() => window.dispatchEvent(new Event('itsmine:focus-search')), 30)
      }
    },
    { description: 'Global search' }
  )
  // Registered after "/" on purpose: a symbol shortcut matches with or without Shift,
  // so "?" must be the newer registration to win over "/" on Shift+/.
  useShortcut('?', () => openShortcuts(), {
    description: 'Show keyboard shortcuts',
    when: () => !command.open,
  })

  // G-then-X navigation chords and O-then-X open menus.
  // ui-sdk beta.26 treats spaces in a shortcut as alternatives, not sequences, so chords are handled here.
  // A lone "o" waits briefly (240ms) for a second key, then acts as "open focused row".
  const chordHandlers = useRef({ canChat: false, canLedger: false, hasSource: false })
  chordHandlers.current = { canChat: sourceKind === 'chat', canLedger: sourceKind === 'ledger', hasSource: Boolean(sourceKind) }

  useEffect(() => {
    type Pending = { prefix: 'g' | 'o'; at: number; timer: number | null }
    let pending: Pending | null = null
    const clearPending = () => {
      if (pending?.timer) window.clearTimeout(pending.timer)
      pending = null
    }
    const isTypingTarget = (t: EventTarget | null): boolean => {
      if (!(t instanceof HTMLElement)) return false
      if (t.isContentEditable) return true
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true
      return false
    }
    const inPopup = (t: EventTarget | null): boolean => {
      if (!(t instanceof Element)) return false
      return Boolean(
        t.closest('[data-slot="command"]') ||
          t.closest('[data-slot="menu-content"]') ||
          t.closest('[data-slot="popover-content"]') ||
          t.closest('[data-slot="dialog-content"]') ||
          t.closest('[data-slot="listbox"]')
      )
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || e.isComposing) {
        clearPending()
        return
      }
      if (isTypingTarget(e.target) || inPopup(e.target)) {
        clearPending()
        return
      }
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
      const now = performance.now()
      const h = chordHandlers.current
      if (pending && now - pending.at <= 1300) {
        const prefix = pending.prefix
        if (prefix === 'g') {
          if (key === 'c' && h.canChat) {
            clearPending()
            e.preventDefault()
            e.stopPropagation()
            go('chats')
            return
          }
          if (key === 'o' && h.canChat) {
            clearPending()
            e.preventDefault()
            e.stopPropagation()
            go('contacts')
            return
          }
          if (key === 'm' && h.canChat) {
            clearPending()
            e.preventDefault()
            e.stopPropagation()
            go('media')
            return
          }
          if (key === 's' && h.hasSource) {
            clearPending()
            e.preventDefault()
            e.stopPropagation()
            go('search')
            setTimeout(() => window.dispatchEvent(new Event('itsmine:focus-search')), 30)
            return
          }
          if (key === 'a' && h.canLedger) {
            clearPending()
            e.preventDefault()
            e.stopPropagation()
            go('accounts')
            return
          }
          if (key === 't' && h.canLedger) {
            clearPending()
            e.preventDefault()
            e.stopPropagation()
            go('transactions')
            return
          }
        }
        if (prefix === 'o') {
          if (key === 'c' && h.canChat) {
            clearPending()
            e.preventDefault()
            e.stopPropagation()
            openCommand('open-chat')
            return
          }
          if (key === 'o' && h.canChat) {
            clearPending()
            e.preventDefault()
            e.stopPropagation()
            openCommand('open-contact')
            return
          }
          if (key === 'a' && h.canLedger) {
            clearPending()
            e.preventDefault()
            e.stopPropagation()
            openCommand('open-account')
            return
          }
          if (key === 't' && h.canLedger) {
            clearPending()
            e.preventDefault()
            e.stopPropagation()
            openCommand('open-transaction')
            return
          }
        }
        clearPending()
      }
      if (key === 'g') {
        e.preventDefault()
        e.stopPropagation()
        pending = { prefix: 'g', at: now, timer: null }
        return
      }
      if (key === 'o') {
        e.preventDefault()
        e.stopPropagation()
        const timer = window.setTimeout(() => {
          const p = pending
          pending = null
          if (p && p.prefix === 'o') openFocusedNow()
        }, 240)
        pending = { prefix: 'o', at: now, timer }
        return
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      clearPending()
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [go, openCommand])

  // Copy ID / link of focused row
  useShortcut(
    'mod+.',
    () => {
      const f = getFocus()
      if (f.selectedKeys.length > 1) {
        copyText(f.selectedKeys.join('\n'), `${f.selectedKeys.length} IDs`)
        return
      }
      const item = f.item
      if (!item) {
        showToast('Nothing focused to copy')
        return
      }
      if (item.kind === 'txn') copyId(item.key, 'Transaction key')
      else if (item.kind === 'message') copyId(item.id, 'Message ID')
      else if (item.kind === 'chat') copyId(item.id, 'Chat ID')
      else if (item.kind === 'contact') copyId(item.id, 'Contact ID')
      else copyId(item.id, 'Account ID')
    },
    { description: 'Copy ID of selected row' }
  )
  useShortcut(
    'mod+shift+,',
    () => {
      const f = getFocus()
      if (f.link) copyLink(f.link, 'Link')
      else showToast('Nothing focused to link')
    },
    { description: 'Copy link to selected row' }
  )

  // Peek closes with Escape or Space (registered after view shortcuts so it wins while open).
  useShortcut(peek ? 'escape' : null, () => setPeek(null), { description: 'Close peek', allowInInput: true })
  useShortcut(peek ? 'space' : null, () => setPeek(null), { description: 'Close peek' })

  const ctx: AppContextValue = useMemo(
    () => ({
      now,
      theme,
      effectiveTheme,
      setTheme,
      sidebarCollapsed,
      setSidebarCollapsed,
      toggleSidebar,
      favorites,
      toggleFavorite,
      isFavorite,
      display,
      setDisplay,
      rowHeight: display.density === 'compact' ? 36 : 40,
      openCommand,
      openShortcuts,
      lightbox,
      openLightbox,
      closeLightbox,
      copyText,
      copyId,
      copyLink,
      peek,
      setPeek,
      findRowEl,
    }),
    [
      now,
      theme,
      effectiveTheme,
      setTheme,
      sidebarCollapsed,
      setSidebarCollapsed,
      toggleSidebar,
      favorites,
      toggleFavorite,
      isFavorite,
      display,
      setDisplay,
      openCommand,
      openShortcuts,
      lightbox,
      openLightbox,
      closeLightbox,
      copyText,
      copyId,
      copyLink,
      peek,
      setPeek,
    ]
  )

  function renderView() {
    switch (route.view) {
      case 'root':
        return (
          <div className="view">
            <EmptyState icon="layers" title={sourcesLoaded ? 'No sources configured' : 'Opening itsmine'} delayed>
              {sourcesLoaded ? 'Add a WhatsApp, Telegram or bank connector to your config.' : 'Reading local cache…'}
            </EmptyState>
          </div>
        )
      case 'chats':
        return <ChatsView key={route.source} route={route} />
      case 'chat':
        return <ChatView key={`${route.source}:${route.chatId}`} route={route} />
      case 'contacts':
        return <ContactsView key={route.source} route={route} />
      case 'media':
        return <MediaView key={route.source} route={route} />
      case 'search':
        return <SearchView key={route.source} route={route} />
      case 'accounts':
        return <AccountsView key={route.source} route={route} />
      case 'transactions':
        return <TransactionsView key={route.source} route={route} />
      case 'mcp-settings':
        return <McpSettingsView />
    }
  }

  const unknownSource =
    route.view !== 'root' &&
    route.view !== 'mcp-settings' &&
    sourcesLoaded &&
    !sources.some((s) => s.name === route.source)

  // On phones, detail views and the chat thread replace the global top bar with their own header
  // (back, title, actions) so there is only one header row.
  const hideTopBar =
    isPhone &&
    (route.view === 'chat' ||
      (route.view === 'contacts' && Boolean(route.contactId)) ||
      (route.view === 'accounts' && Boolean(route.accountId)) ||
      (route.view === 'transactions' && Boolean(route.key)))

  const mainPane = (
    <div className={`main${hideTopBar ? ' no-topbar' : ''}`}>
      {!hideTopBar && <TopBar />}
      <div className="content">
        {unknownSource ? (
          <div className="view">
            <EmptyState icon="alert" title={`Unknown source “${route.source}”`}>
              {sources.length ? (
                <button
                  className="btn btn-sm"
                  onClick={() => navigate(defaultUrlForSource(sources[0]!))}
                >
                  Go to {sources[0]!.name}
                </button>
              ) : null}
            </EmptyState>
          </div>
        ) : (
          renderView()
        )}
      </div>
    </div>
  )

  return (
    <AppContext.Provider value={ctx}>
      <div className="app">
        {isPhone ? (
          <>
            <Sidebar
              mobileOpen={drawerOpen}
              onNavigate={() => setDrawerOpen(false)}
              onClose={() => setDrawerOpen(false)}
            />
            <div
              className={`sidebar-backdrop${drawerOpen ? ' open' : ''}`}
              onClick={() => setDrawerOpen(false)}
              aria-hidden="true"
            />
            {mainPane}
          </>
        ) : (
          <Resizable
            className="app-shell"
            autoSaveId={SHELL_AUTOSAVE_ID}
            controller={sidebarController}
            onLayoutChange={onShellLayoutChange}
          >
            <ResizablePanel
              id="sidebar"
              defaultSize="232px"
              minSize="160px"
              maxSize="400px"
              collapsible
              collapsedSize="0px"
            >
              <Sidebar />
            </ResizablePanel>
            <ResizableHandle aria-label="Resize sidebar" className="sidebar-handle" />
            <ResizablePanel id="main">{mainPane}</ResizablePanel>
          </Resizable>
        )}
        <CommandMenu open={command.open} initialPage={command.page} sessionKey={command.sessionKey} onClose={closeCommand} />
        <ShortcutsHelp open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        <PeekCard />
        <Lightbox />
        <CodePrompt />
        <ToastHost />
      </div>
    </AppContext.Provider>
  )
}

export { commandPagesForSource, routeToUrl }

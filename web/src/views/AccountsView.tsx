import { Menu, MenuContent, MenuContextTrigger, MenuItem, MenuItemIcon, MenuSeparator } from '@ui-sdk/react/menu'
import { Resizable, ResizableHandle, ResizablePanel } from '@ui-sdk/react/resizable'
import { useShortcut } from '@ui-sdk/react/shortcuts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { Avatar } from '../components/Avatar'
import { BalanceChart } from '../components/BalanceChart'
import { EmptyState } from '../components/Empty'
import { Kbd } from '../components/Kbd'
import { VirtualGroupList, type VGroup } from '../components/VirtualGroupList'
import { Icon } from '../icons'
import { showToast } from '../components/Toast'
import { formatMoney } from '../lib/decimal'
import { setOpenFocused } from '../lib/chords'
import { useFocusEffect, type FocusState } from '../lib/focus'
import { formatDateTime, formatRelative, formatUnix } from '../lib/format'
import { blurActiveIfNotInput, useIsPhone } from '../lib/hooks'
import { closeDetail, getViewState, navigate, routeToUrl, saveViewState, useLocation, type Route } from '../lib/router'
import { ensureBalances, ensureSource, useStoreSelector } from '../lib/store'
import { formatLastSuccess, formatNextRun, syncStateLabel } from '../lib/syncControl'
import { triggerSyncNow, useSyncMonitor } from '../lib/syncMonitor'
import { computeRowTop, ensureScrollForRow } from '../lib/virtual'
import { EMPTY_FILTERS } from '../lib/transactions'
import type { Account, SyncStatus } from '../lib/types'

type Saved = { cursor: string | null; scrollTop: number; selected: string[] }

function AccountDetail({
  source,
  account,
  onClose,
}: {
  source: string
  account: Account
  onClose: () => void
}) {
  const app = useApp()
  const isPhone = useIsPhone()
  const balances = useStoreSelector((s) => s.data[source]?.balances[account.id])
  const isFav = app.isFavorite(source, 'account', account.id)
  const link = `/s/${encodeURIComponent(source)}/accounts/${encodeURIComponent(account.id)}`

  useEffect(() => {
    void ensureBalances(source, account.id)
  }, [source, account.id])

  const goTxns = () => {
    navigate(
      routeToUrl({
        view: 'transactions',
        source,
        key: null,
        filters: { ...EMPTY_FILTERS, account: [account.id] },
        group: 'month',
      })
    )
  }

  return (
    <div className="detail-panel">
      <div className="detail-head">
        <div className="detail-title-row">
          <button className="icon-btn mobile-back" aria-label="Back to accounts" onClick={onClose}>
            <Icon name="chevronLeft" size={18} />
          </button>
          <span className="detail-title" dir="auto">
            {isPhone ? account.institution : 'Account'}
          </span>
        </div>
        <div className="detail-head-actions">
          <button
            className={`icon-btn${isFav ? ' is-fav' : ''}`}
            aria-label="Toggle favorite"
            title={isFav ? 'Remove from favorites' : 'Add to favorites'}
            onClick={() => app.toggleFavorite(source, 'account', account.id)}
          >
            <Icon name="star" size={14} />
          </button>
          <button className="icon-btn" aria-label="Copy account ID" title="Copy account ID (⌘.)" onClick={() => app.copyId(account.id, 'Account ID')}>
            <Icon name="copy" size={14} />
          </button>
          <button className="icon-btn" aria-label="Copy link" title="Copy link (⌘⇧,)" onClick={() => app.copyLink(link, 'Account link')}>
            <Icon name="link" size={14} />
          </button>
          <button className="icon-btn detail-close" aria-label="Close account" title="Back (Esc)" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>
      </div>
      <div className="detail-body">
        <div className="chat-info-head">
          <Avatar name={account.institution} id={account.institution} size={36} square />
          <div className="chat-info-title">
            <strong>{account.institution}</strong>
            <span className="mono">{account.id}</span>
          </div>
        </div>
        <div className="account-balance-big">
          {account.balance ? (
            <>
              <span className={`big-amount${account.balance.amount.startsWith('-') ? ' neg' : ''}`}>
                {formatMoney(account.balance.amount, account.balance.currency)}
              </span>
              <span className="muted small">
                {formatRelative(account.balance.read_at_s, app.now)}
                {account.balance.stated_date ? ` · stated ${account.balance.stated_date}` : ''}
              </span>
            </>
          ) : (
            <span className="muted">No balance reported</span>
          )}
        </div>
        <dl className="props">
          <dt>Institution</dt>
          <dd>{account.institution}</dd>
          <dt>Account ID</dt>
          <dd className="mono">{account.id}</dd>
          <dt>Currency</dt>
          <dd>{account.currency}</dd>
          <dt>Balance</dt>
          <dd>
            {account.balance ? (
              <>
                <div>
                  {account.balance.amount} {account.balance.currency}
                </div>
                <div className="muted small">
                  read {formatDateTime(account.balance.read_at_s)} · unix {formatUnix(account.balance.read_at_s)}
                </div>
                <div className="muted small">stated_date: {account.balance.stated_date ?? 'null'}</div>
              </>
            ) : (
              <span className="muted">null</span>
            )}
          </dd>
          <dt>Favorite</dt>
          <dd>{isFav ? 'Yes' : 'No'}</dd>
        </dl>
        <div className="detail-media-actions">
          <button className="btn btn-xs btn-primary" onClick={goTxns}>
            <Icon name="receipt" size={12} /> View transactions
          </button>
        </div>

        <section className="detail-section">
          <h4>Balance history</h4>
          {balances ? (
            balances.length ? (
              <BalanceChart balances={balances} currency={account.currency} />
            ) : (
              <div className="muted small">No balance history stored for this account.</div>
            )
          ) : (
            <div className="muted small delayed-fade">Loading balance history…</div>
          )}
        </section>
      </div>
    </div>
  )
}

function LedgerSyncStrip({
  source,
  status,
  now,
  pending,
  onSyncNow,
}: {
  source: string
  status: SyncStatus
  now: number
  pending: boolean
  onSyncNow: () => void
}) {
  const running = status.state === 'running'
  const needsCode = status.state === 'needs_code'
  const busy = running || pending
  const disabled = busy || needsCode
  const stateText = pending && !running ? 'Starting' : syncStateLabel(status.state)
  return (
    <div className="ledger-sync-strip" aria-label={`Sync status for ${source}`}>
      <div className="ledger-sync-main">
        <div className="ledger-sync-line">
          <span className={`sync-dot sync-${status.state}`} aria-hidden="true" />
          <span className="ledger-sync-state">{stateText}</span>
          {status.message && (
            <span className="ledger-sync-message" title={status.message}>
              {status.message}
            </span>
          )}
        </div>
        <div className="ledger-sync-meta">
          <span>Last success {formatLastSuccess(status.last_success, now)}</span>
          <span className="ledger-sync-sep">·</span>
          <span>Next run {formatNextRun(status.next_run, now)}</span>
        </div>
      </div>
      <button
        type="button"
        className="btn btn-xs ledger-sync-btn"
        onClick={onSyncNow}
        disabled={disabled}
        title={
          running
            ? 'A sync runs now'
            : needsCode
              ? 'Enter the one-time code first'
              : pending
                ? 'Starting sync'
                : 'Sync now'
        }
      >
        <Icon name="refresh" size={12} />
        {running ? 'Syncing…' : pending ? 'Starting…' : 'Sync now'}
      </button>
    </div>
  )
}

export function AccountsView({ route }: { route: Extract<Route, { view: 'accounts' }> }) {
  const { source } = route
  const app = useApp()
  const loc = useLocation()
  const accounts = useStoreSelector((s) => s.data[source]?.accounts ?? null)
  const balancesMap = useStoreSelector((s) => s.data[source]?.balances)
  const error = useStoreSelector((s) => s.data[source]?.error ?? null)
  const isPhone = useIsPhone()
  const rowH = isPhone ? (app.display.density === 'compact' ? 54 : 64) : app.display.density === 'compact' ? 38 : 44
  const headerH = isPhone ? 32 : 28
  const monitor = useSyncMonitor()
  const syncStatus = monitor.supported ? monitor.statuses.find((s) => s.source === source) ?? null : null
  const [syncPending, setSyncPending] = useState(false)

  useEffect(() => {
    ensureSource(source)
  }, [source])

  const onSyncNow = useCallback(() => {
    setSyncPending(true)
    void triggerSyncNow(source)
      .catch((err) => showToast('Sync failed', (err as Error)?.message))
      .finally(() => setSyncPending(false))
  }, [source])

  const saved = useMemo(() => getViewState<Saved>(loc.key), [loc.key])
  const [cursor, setCursor] = useState<string | null>(saved?.cursor ?? route.accountId)
  const [selected, setSelected] = useState<Set<string>>(() => new Set(saved?.selected ?? []))
  const [anchor, setAnchor] = useState<string | null>(route.accountId ?? saved?.cursor ?? null)
  const listEl = useRef<HTMLDivElement | null>(null)
  const pendingScroll = useRef<number | null>(saved?.scrollTop ?? null)

  const sorted = useMemo(() => {
    if (!accounts) return null
    return [...accounts].sort((a, b) => a.institution.localeCompare(b.institution) || a.id.localeCompare(b.id))
  }, [accounts])

  const groups: VGroup<Account>[] = useMemo(() => {
    if (!sorted) return []
    const map = new Map<string, Account[]>()
    for (const a of sorted) {
      const arr = map.get(a.institution)
      if (arr) arr.push(a)
      else map.set(a.institution, [a])
    }
    return [...map.entries()].map(([inst, rows]) => ({
      key: inst,
      label: (
        <span className="vgroup-label">
          <span>{inst}</span>
          <span className="vgroup-count">{rows.length}</span>
        </span>
      ),
      rows,
    }))
  }, [sorted])

  const flatIds = useMemo(() => groups.flatMap((g) => g.rows.map((a) => a.id)), [groups])

  useEffect(() => {
    const s = getViewState<Saved>(loc.key)
    if (s) {
      setCursor(s.cursor)
      setSelected(new Set(s.selected))
      setAnchor(s.cursor)
      pendingScroll.current = s.scrollTop
      if (listEl.current) {
        listEl.current.scrollTop = s.scrollTop
        pendingScroll.current = null
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.key])

  useEffect(() => {
    if (route.accountId) setCursor(route.accountId)
  }, [route.accountId])

  const save = useCallback(
    (patch: Partial<Saved>) => {
      saveViewState(loc.key, {
        cursor,
        selected: [...selected],
        scrollTop: listEl.current?.scrollTop ?? 0,
        ...patch,
      })
    },
    [loc.key, cursor, selected]
  )
  useEffect(() => {
    save({})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, selected])

  const baseListUrl = `/s/${encodeURIComponent(source)}/accounts`

  const openAccount = useCallback(
    (id: string) => {
      saveViewState(loc.key, { cursor: id, selected: [...selected], scrollTop: listEl.current?.scrollTop ?? 0 } satisfies Saved)
      const url = `/s/${encodeURIComponent(source)}/accounts/${encodeURIComponent(id)}`
      if (route.accountId || loc.openedFrom) navigate(url, { replace: true })
      else navigate(url, { openedFrom: loc.key })
    },
    [source, route.accountId, loc.key, loc.openedFrom, selected]
  )

  const closeAccount = useCallback(() => {
    closeDetail(baseListUrl)
  }, [baseListUrl])

  const scrollToAccount = useCallback(
    (id: string) => {
      const el = listEl.current
      if (!el) return
      const top = computeRowTop(
        groups.map((g) => ({ key: g.key, rows: g.rows })),
        (r) => r.id,
        id,
        rowH,
        headerH,
        (k) => groups.find((g) => g.key === k)?.label != null
      )
      if (top == null) return
      const target = ensureScrollForRow(el.scrollTop, el.clientHeight, top, rowH, headerH)
      if (target != null) el.scrollTop = target
      requestAnimationFrame(() => {
        el.querySelector<HTMLElement>(`[data-row-key="account:${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' })
      })
    },
    [groups, rowH]
  )

  const moveCursor = useCallback(
    (delta: number, openAfter = false) => {
      blurActiveIfNotInput()
      if (!flatIds.length) return
      const idx = cursor ? flatIds.indexOf(cursor) : -1
      let next = idx + delta
      if (idx < 0) next = delta > 0 ? 0 : flatIds.length - 1
      next = Math.max(0, Math.min(flatIds.length - 1, next))
      const id = flatIds[next]!
      setCursor(id)
      setAnchor(id)
      scrollToAccount(id)
      if (openAfter || route.accountId) openAccount(id)
    },
    [flatIds, cursor, scrollToAccount, openAccount, route.accountId]
  )

  useShortcut('j', () => moveCursor(1), { description: 'Next account' })
  useShortcut('k', () => moveCursor(-1), { description: 'Previous account' })
  useShortcut('down', () => moveCursor(1), { description: 'Next account' })
  useShortcut('up', () => moveCursor(-1), { description: 'Previous account' })
  useShortcut('shift+j', () => moveCursor(1, true), { description: 'Open next account' })
  useShortcut('shift+k', () => moveCursor(-1, true), { description: 'Open previous account' })
  const openFocused = useCallback(() => {
    if (cursor) openAccount(cursor)
  }, [cursor, openAccount])
  useShortcut('enter', openFocused, { description: 'Open account' })
  useEffect(() => {
    setOpenFocused(openFocused)
    return () => setOpenFocused(null)
  }, [openFocused])
  useShortcut('x', () => {
    if (!cursor) return
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(cursor)) next.delete(cursor)
      else next.add(cursor)
      return next
    })
  }, { description: 'Select account' })
  useShortcut('mod+a', () => setSelected(new Set(flatIds)), { description: 'Select all accounts' })
  useShortcut('space', () => {
    if (!cursor || !sorted) return
    const a = sorted.find((x) => x.id === cursor)
    if (a) app.setPeek({ type: 'account', source, account: a, key: `account:${a.id}`, balances: balancesMap?.[a.id] })
  }, { description: 'Peek account' })
  useShortcut(
    'escape',
    () => {
      if (route.accountId) closeAccount()
      else if (selected.size) setSelected(new Set())
      else if (cursor) setCursor(null)
    },
    { description: 'Close account / back', allowInInput: false }
  )

  const cursorAccount = cursor && sorted ? sorted.find((a) => a.id === cursor) ?? null : null
  const openAccountObj = route.accountId && accounts ? accounts.find((a) => a.id === route.accountId) ?? null : null
  const focusTarget = openAccountObj ?? cursorAccount
  const focusState: FocusState = useMemo(
    () => ({
      item: focusTarget
        ? { kind: 'account', source, id: focusTarget.id, institution: focusTarget.institution, currency: focusTarget.currency }
        : null,
      link: focusTarget ? `/s/${encodeURIComponent(source)}/accounts/${encodeURIComponent(focusTarget.id)}` : null,
      selectedCount: selected.size,
      selectedKeys: [...selected],
      source,
    }),
    [focusTarget, selected, source]
  )
  useFocusEffect(focusState, [focusState])

  const onViewport = useCallback(
    (el: HTMLDivElement) => {
      listEl.current = el
      const top = pendingScroll.current ?? getViewState<Saved>(loc.key)?.scrollTop ?? null
      if (top != null) {
        el.scrollTop = top
        pendingScroll.current = null
      }
    },
    [loc.key]
  )

  if (!accounts) {
    return (
      <div className="view view-list">
        <EmptyState icon="landmark" title={error ? 'Could not load accounts' : 'Loading accounts'} delayed={!error}>
          {error ?? 'Reading the ledger…'}
        </EmptyState>
      </div>
    )
  }

  const list = (
    <div className="list-pane">
      <div className="list-toolbar">
        <span className="list-toolbar-title">
          Accounts <span className="count">{accounts.length}</span>
        </span>
      </div>
      {syncStatus && (
        <LedgerSyncStrip
          source={source}
          status={syncStatus}
          now={app.now}
          pending={syncPending}
          onSyncNow={onSyncNow}
        />
      )}
      <VirtualGroupList<Account>
        groups={groups}
        rowHeight={rowH}
        headerHeight={headerH}
        rowKey={(a) => `account:${a.id}`}
        ariaLabel="Accounts"
        onViewport={onViewport}
        onScroll={() => save({})}
        empty={<EmptyState icon="landmark" title="No accounts yet" />}
        renderRow={(a) => {
          const isFav = app.isFavorite(source, 'account', a.id)
          const neg = a.balance?.amount.startsWith('-')
          return (
            <Menu
              onAction={(action) => {
                if (action === 'open') openAccount(a.id)
                else if (action === 'peek')
                  app.setPeek({ type: 'account', source, account: a, key: `account:${a.id}`, balances: balancesMap?.[a.id] })
                else if (action === 'copy-id') app.copyId(a.id, 'Account ID')
                else if (action === 'copy-link')
                  app.copyLink(`/s/${encodeURIComponent(source)}/accounts/${encodeURIComponent(a.id)}`, 'Account link')
                else if (action === 'fav') app.toggleFavorite(source, 'account', a.id)
                else if (action === 'txns')
                  navigate(
                    routeToUrl({ view: 'transactions', source, key: null, filters: { ...EMPTY_FILTERS, account: [a.id] }, group: 'month' })
                  )
              }}
            >
              <MenuContextTrigger
                tabIndex={-1}
                className={`row account-row${cursor === a.id ? ' cursor' : ''}${selected.has(a.id) ? ' selected' : ''}${route.accountId === a.id ? ' opened' : ''}`}
                data-row-key={`account:${a.id}`}
                onClick={(e: React.MouseEvent) => {
                  if (e.shiftKey) {
                    const an = anchor ?? a.id
                    const ia = flatIds.indexOf(an)
                    const ib = flatIds.indexOf(a.id)
                    setSelected((prev) => {
                      const next = new Set(prev)
                      if (ia >= 0 && ib >= 0) {
                        const [lo, hi] = ia < ib ? [ia, ib] : [ib, ia]
                        for (let i = lo; i <= hi; i++) next.add(flatIds[i]!)
                      } else next.add(a.id)
                      return next
                    })
                    setCursor(a.id)
                    return
                  }
                  if (e.metaKey || e.ctrlKey) {
                    setSelected((prev) => {
                      const next = new Set(prev)
                      if (next.has(a.id)) next.delete(a.id)
                      else next.add(a.id)
                      return next
                    })
                    setCursor(a.id)
                    return
                  }
                  setCursor(a.id)
                  setAnchor(a.id)
                  openAccount(a.id)
                }}
              >
                {selected.has(a.id) && (
                  <span className="row-check">
                    <Icon name="check" size={12} />
                  </span>
                )}
                <Avatar name={a.institution} id={a.institution} size={isPhone ? 32 : 26} square />
                <div className="account-row-main">
                  <div className="account-row-top">
                    <span className="account-row-name">{a.institution}</span>
                    {isFav && <Icon name="star" size={12} className="fav-icon" />}
                    <span className="account-row-id mono">{a.id}</span>
                  </div>
                  <div className="account-row-sub">
                    <span>{a.currency}</span>
                    {a.balance && (
                      <span className="muted small">
                        {' '}
                        · read {formatRelative(a.balance.read_at_s, app.now)}
                        {a.balance.stated_date ? ` · stated ${a.balance.stated_date}` : ''}
                      </span>
                    )}
                  </div>
                </div>
                <div className="account-row-balance">
                  {a.balance ? (
                    <span className={`txn-amount${neg ? ' neg' : ' pos'}`}>
                      {formatMoney(a.balance.amount, a.balance.currency)}
                    </span>
                  ) : (
                    <span className="muted">No balance</span>
                  )}
                </div>
              </MenuContextTrigger>
              <MenuContent className="menu">
                <MenuItem value="open" shortcut="enter">
                  <MenuItemIcon>
                    <Icon name="landmark" size={14} />
                  </MenuItemIcon>
                  Open account
                </MenuItem>
                <MenuItem value="peek" shortcut="space">
                  <MenuItemIcon>
                    <Icon name="eye" size={14} />
                  </MenuItemIcon>
                  Peek
                </MenuItem>
                <MenuItem value="txns">
                  <MenuItemIcon>
                    <Icon name="receipt" size={14} />
                  </MenuItemIcon>
                  View transactions
                </MenuItem>
                <MenuSeparator />
                <MenuItem value="copy-id" shortcut="mod+.">
                  <MenuItemIcon>
                    <Icon name="copy" size={14} />
                  </MenuItemIcon>
                  Copy account ID
                </MenuItem>
                <MenuItem value="copy-link" shortcut="mod+shift+,">
                  <MenuItemIcon>
                    <Icon name="link" size={14} />
                  </MenuItemIcon>
                  Copy link to account
                </MenuItem>
                <MenuItem value="fav">
                  <MenuItemIcon>
                    <Icon name="star" size={14} />
                  </MenuItemIcon>
                  {isFav ? 'Remove from favorites' : 'Add to favorites'}
                </MenuItem>
              </MenuContent>
            </Menu>
          )
        }}
      />
      <div className="list-footer-hint">
        <Kbd keys="j" />
        <Kbd keys="k" />
        <span>navigate</span>
        <Kbd keys="enter" />
        <span>open</span>
        <Kbd keys="shift+j" />
        <span>next</span>
        <Kbd keys="x" />
        <span>select</span>
      </div>
    </div>
  )

  const detail = openAccountObj ? (
    <AccountDetail source={source} account={openAccountObj} onClose={closeAccount} />
  ) : route.accountId ? (
    <div className="detail-panel">
      <EmptyState icon="landmark" title="Account not found">
        <span className="mono small">{route.accountId}</span>
      </EmptyState>
    </div>
  ) : null

  if (isPhone) {
    return (
      <div className="view view-accounts">
        <div className="list-split-mobile">{detail ?? list}</div>
      </div>
    )
  }

  return (
    <div className="view view-accounts">
      {detail ? (
        <Resizable key="split" className="list-split" autoSaveId="itsmine-accounts-split" defaultLayout={[45, 55]}>
          <ResizablePanel id="accounts-list" defaultSize={45} minSize="230px">
            {list}
          </ResizablePanel>
          <ResizableHandle aria-label="Resize account detail" className="resize-handle" />
          <ResizablePanel id="accounts-detail" defaultSize={55} minSize="240px">
            {detail}
          </ResizablePanel>
        </Resizable>
      ) : (
        <Resizable key="single" className="list-split" autoSaveId="itsmine-accounts-split">
          <ResizablePanel id="accounts-list">{list}</ResizablePanel>
        </Resizable>
      )}
    </div>
  )
}

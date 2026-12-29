import { Menu, MenuContent, MenuContextTrigger, MenuItem, MenuItemIcon, MenuSeparator } from '@ui-sdk/react/menu'
import { Popover, PopoverContent, PopoverTitle } from '@ui-sdk/react/popover'
import { Input } from '@ui-sdk/react/input'
import { Listbox, ListboxItem, ListboxItemIndicator } from '@ui-sdk/react/listbox'
import { Resizable, ResizableHandle, ResizablePanel } from '@ui-sdk/react/resizable'
import { useShortcut } from '@ui-sdk/react/shortcuts'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../context'
import { EmptyState } from '../components/Empty'
import { Kbd } from '../components/Kbd'
import { TransactionDetail } from '../components/TransactionDetail'
import { VirtualGroupList, type VGroup } from '../components/VirtualGroupList'
import { Icon } from '../icons'
import { formatMoney, sumByCurrency } from '../lib/decimal'
import { prefetchTxnDetail } from '../lib/detailCache'
import { setOpenFocused } from '../lib/chords'
import { useFocusEffect, type FocusState } from '../lib/focus'
import { formatDateString } from '../lib/format'
import { blurActiveIfNotInput, useIsPhone } from '../lib/hooks'
import { closeDetail, getViewState, navigate, routeToUrl, saveViewState, useLocation, type Route } from '../lib/router'
import { ensureSource, useStoreSelector } from '../lib/store'
import {
  categoryLabel,
  categoryToken,
  describeFilters,
  EMPTY_FILTERS,
  filterTransactions,
  groupTransactions,
  hasActiveFilters,
  transactionFacets,
  type TxnFilters,
} from '../lib/transactions'
import { computeRowTop, ensureScrollForRow } from '../lib/virtual'
import { getFilterAnchor, setFilterOpener } from '../lib/viewControls'
import type { Account, Txn } from '../lib/types'

type Saved = { cursor: string | null; scrollTop: number; selected: string[] }

const EMPTY_ACCOUNTS: Account[] = []

function filterRowKey(t: Txn): string {
  return `txn:${t.key}`
}

function FilterPanel({
  filters,
  facets,
  onChange,
  onClear,
}: {
  filters: TxnFilters
  facets: ReturnType<typeof transactionFacets>
  onChange: (patch: Partial<TxnFilters>) => void
  onClear: () => void
}) {
  const [qText, setQText] = useState(filters.q)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setQText(filters.q)
  }, [filters.q])

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  const applyQ = (v: string) => {
    setQText(v)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      if (v !== filters.q) onChange({ q: v })
    }, 200)
  }

  const listProps = (key: keyof TxnFilters, values: string[], render?: (v: string) => string) => (
    <Listbox
      multiple
      activation="automatic"
      aria-label={String(key)}
      className="filter-listbox"
      value={filters[key] as string[]}
      onValueChange={(vals) => {
        if (Array.isArray(vals)) onChange({ [key]: vals } as Partial<TxnFilters>)
      }}
    >
      {values.map((v) => (
        <ListboxItem key={v} value={v} label={render ? render(v) : v}>
          <span dir="auto">{render ? render(v) : v}</span>
          <ListboxItemIndicator>
            <Icon name="check" size={12} />
          </ListboxItemIndicator>
        </ListboxItem>
      ))}
    </Listbox>
  )

  return (
    <div className="filter-panel txn-filter-panel">
      <div className="filter-head">
        <PopoverTitle className="filter-title">Filter transactions</PopoverTitle>
        <button className="btn btn-xs" onClick={onClear} disabled={!hasActiveFilters(filters)}>
          Clear all
        </button>
      </div>
      <div className="filter-field">
        <label className="filter-label" htmlFor="txn-filter-q">
          Description, memo, identifier
        </label>
        <Input
          id="txn-filter-q"
          type="text"
          placeholder="Search transactions…"
          value={qText}
          onChange={(e) => applyQ(e.target.value)}
        />
      </div>
      <div className="filter-grid">
        <div className="filter-field">
          <div className="filter-label">Status</div>
          {listProps('status', ['completed', 'pending'])}
        </div>
        <div className="filter-field">
          <div className="filter-label">Kind</div>
          {listProps('kind', ['normal', 'installments'])}
        </div>
        <div className="filter-field">
          <div className="filter-label">Account</div>
          {listProps('account', facets.accounts.map((a) => a.id), (v) => facets.accounts.find((a) => a.id === v)?.label ?? v)}
        </div>
        <div className="filter-field">
          <div className="filter-label">Category</div>
          {listProps('category', facets.categories, (v) => categoryLabel(v))}
        </div>
        <div className="filter-field">
          <div className="filter-label">Institution</div>
          {listProps('institution', facets.institutions)}
        </div>
        <div className="filter-field">
          <div className="filter-label">Currency</div>
          {listProps('currency', facets.currencies)}
        </div>
      </div>
      <div className="filter-dates">
        <div className="filter-field">
          <label className="filter-label" htmlFor="txn-filter-from">
            From date
          </label>
          <Input
            id="txn-filter-from"
            type="date"
            value={filters.from}
            onChange={(e) => onChange({ from: e.target.value })}
          />
        </div>
        <div className="filter-field">
          <label className="filter-label" htmlFor="txn-filter-to">
            To date
          </label>
          <Input id="txn-filter-to" type="date" value={filters.to} onChange={(e) => onChange({ to: e.target.value })} />
        </div>
      </div>
      <div className="filter-hint muted small">Filters apply live. Hold Shift or ⌘ to select several options.</div>
    </div>
  )
}

export function TransactionsView({ route }: { route: Extract<Route, { view: 'transactions' }> }) {
  const { source } = route
  const app = useApp()
  const loc = useLocation()
  const txns = useStoreSelector((s) => s.data[source]?.transactions ?? null)
  const accounts = useStoreSelector((s) => s.data[source]?.accounts ?? EMPTY_ACCOUNTS)
  const error = useStoreSelector((s) => s.data[source]?.error ?? null)
  const isPhone = useIsPhone()
  const rowH = isPhone ? (app.display.density === 'compact' ? 54 : 64) : app.display.density === 'compact' ? 36 : 40
  const headerH = isPhone ? 44 : 32

  useEffect(() => {
    ensureSource(source)
  }, [source])

  const saved = useMemo(() => getViewState<Saved>(loc.key), [loc.key])
  const [cursor, setCursor] = useState<string | null>(saved?.cursor ?? route.key ?? null)
  const [selected, setSelected] = useState<Set<string>>(() => new Set(saved?.selected ?? []))
  const [anchor, setAnchor] = useState<string | null>(route.key ?? saved?.cursor ?? null)
  const [filterOpen, setFilterOpen] = useState(false)
  const listEl = useRef<HTMLDivElement | null>(null)
  const pendingScroll = useRef<number | null>(saved?.scrollTop ?? null)

  const filters = route.filters
  const filtered = useMemo(() => (txns ? filterTransactions(txns, filters) : null), [txns, filters])
  const facets = useMemo(() => transactionFacets(txns ?? []), [txns])
  const groupsData = useMemo(() => (filtered ? groupTransactions(filtered, route.group, accounts) : []), [filtered, route.group, accounts])
  const total = useMemo(() => sumByCurrency(filtered ?? []), [filtered])

  const groups: VGroup<Txn>[] = useMemo(
    () =>
      groupsData.map((g) => ({
        key: g.key,
        hideHeader: route.group === 'none',
        label: (
          <span className="txn-group-head">
            <span className="vgroup-label">
              <span>{g.label}</span>
              <span className="vgroup-count">{g.count}</span>
            </span>
            <span className="group-totals">
              {g.totals.map((t) => (
                <span key={t.currency} className={`group-total${t.amount.startsWith('-') ? ' neg' : ' pos'}`}>
                  {formatMoney(t.amount, t.currency)}
                </span>
              ))}
            </span>
          </span>
        ),
        rows: g.rows,
      })),
    [groupsData, route.group]
  )

  const flatKeys = useMemo(() => groups.flatMap((g) => g.rows.map((t) => t.key)), [groups])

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
    if (route.key) setCursor(route.key)
  }, [route.key])

  // Prefetch raw JSON for the first rows, so opening a detail is instant.
  useEffect(() => {
    if (!filtered) return
    for (const t of filtered.slice(0, 4)) prefetchTxnDetail(source, t.key)
  }, [filtered, source])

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

  // If the cursor is filtered away, move it to the first visible row.
  useEffect(() => {
    if (cursor && filtered && !filtered.some((t) => t.key === cursor) && selected.size === 0) {
      setCursor(filtered[0]?.key ?? null)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered])

  useEffect(() => {
    setFilterOpener(() => setFilterOpen(true))
    return () => setFilterOpener(null)
  }, [])

  const baseUrl = useCallback(
    (key: string | null) => routeToUrl({ ...route, key, filters: route.filters }),
    [route]
  )

  const openTxn = useCallback(
    (key: string) => {
      saveViewState(loc.key, { cursor: key, selected: [...selected], scrollTop: listEl.current?.scrollTop ?? 0 } satisfies Saved)
      const url = baseUrl(key)
      if (route.key || loc.openedFrom) navigate(url, { replace: true })
      else navigate(url, { openedFrom: loc.key })
    },
    [baseUrl, route.key, loc.key, loc.openedFrom, selected]
  )

  const closeTxn = useCallback(() => {
    closeDetail(baseUrl(null))
  }, [baseUrl])

  const applyFilters = useCallback(
    (patch: Partial<TxnFilters>) => {
      const next = { ...route.filters, ...patch }
      navigate(routeToUrl({ ...route, filters: next }), { replace: true })
    },
    [route]
  )

  const clearFilters = useCallback(() => {
    navigate(routeToUrl({ ...route, filters: EMPTY_FILTERS }), { replace: true })
  }, [route])

  const scrollTo = useCallback(
    (key: string) => {
      const el = listEl.current
      if (!el) return
      const top = computeRowTop(
        groups.map((g) => ({ key: g.key, rows: g.rows })),
        (r) => r.key,
        key,
        rowH,
        headerH,
        (k) => {
          const g = groups.find((x) => x.key === k)
          return Boolean(g && g.label != null && !g.hideHeader)
        }
      )
      if (top == null) return
      const target = ensureScrollForRow(el.scrollTop, el.clientHeight, top, rowH, headerH)
      if (target != null) el.scrollTop = target
      requestAnimationFrame(() => {
        el.querySelector<HTMLElement>(`[data-row-key="txn:${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' })
      })
    },
    [groups, rowH]
  )

  const moveCursor = useCallback(
    (delta: number, openAfter = false) => {
      blurActiveIfNotInput()
      if (!flatKeys.length) return
      const idx = cursor ? flatKeys.indexOf(cursor) : -1
      let next = idx + delta
      if (idx < 0) next = delta > 0 ? 0 : flatKeys.length - 1
      next = Math.max(0, Math.min(flatKeys.length - 1, next))
      const key = flatKeys[next]!
      setCursor(key)
      setAnchor(key)
      prefetchTxnDetail(source, key)
      scrollTo(key)
      if (openAfter || route.key) openTxn(key)
    },
    [flatKeys, cursor, scrollTo, openTxn, source, route.key]
  )

  const toggleSelectAt = useCallback(
    (key: string, mode: 'toggle' | 'range') => {
      setCursor(key)
      setAnchor((a) => a ?? key)
      setSelected((prev) => {
        const next = new Set(prev)
        if (mode === 'toggle') {
          if (next.has(key)) next.delete(key)
          else next.add(key)
        } else {
          const a = anchor ?? key
          const ia = flatKeys.indexOf(a)
          const ib = flatKeys.indexOf(key)
          if (ia >= 0 && ib >= 0) {
            const [lo, hi] = ia < ib ? [ia, ib] : [ib, ia]
            for (let i = lo; i <= hi; i++) next.add(flatKeys[i]!)
          } else next.add(key)
        }
        return next
      })
    },
    [anchor, flatKeys]
  )

  useShortcut('j', () => moveCursor(1), { description: 'Next transaction' })
  useShortcut('k', () => moveCursor(-1), { description: 'Previous transaction' })
  useShortcut('down', () => moveCursor(1), { description: 'Next transaction' })
  useShortcut('up', () => moveCursor(-1), { description: 'Previous transaction' })
  useShortcut('shift+j', () => moveCursor(1, true), { description: 'Open next transaction' })
  useShortcut('shift+k', () => moveCursor(-1, true), { description: 'Open previous transaction' })
  const openFocused = useCallback(() => {
    if (cursor) openTxn(cursor)
  }, [cursor, openTxn])
  useShortcut('enter', openFocused, { description: 'Open transaction' })
  useEffect(() => {
    setOpenFocused(openFocused)
    return () => setOpenFocused(null)
  }, [openFocused])
  useShortcut('x', () => cursor && toggleSelectAt(cursor, 'toggle'), { description: 'Select transaction' })
  useShortcut('mod+a', () => setSelected(new Set(flatKeys)), { description: 'Select all transactions' })
  useShortcut('f', () => setFilterOpen(true), { description: 'Filter transactions' })
  useShortcut('shift+f', () => clearFilters(), { description: 'Clear all filters' })
  useShortcut('space', () => {
    if (!cursor || !txns) return
    const t = txns.find((x) => x.key === cursor)
    if (t) app.setPeek({ type: 'txn', source, txn: t, key: `txn:${t.key}` })
  }, { description: 'Peek transaction' })
  useShortcut(
    'escape',
    () => {
      if (route.key) closeTxn()
      else if (filterOpen) setFilterOpen(false)
      else if (selected.size) setSelected(new Set())
      else if (cursor) setCursor(null)
    },
    { description: 'Close transaction / clear selection', allowInInput: false }
  )

  const cursorTxn = cursor && txns ? txns.find((t) => t.key === cursor) ?? null : null
  const openTxnObj = route.key && txns ? txns.find((t) => t.key === route.key) ?? null : null
  const focusTxn = openTxnObj ?? cursorTxn
  const focusState: FocusState = useMemo(() => {
    if (!focusTxn) return { item: null, link: null, selectedCount: selected.size, selectedKeys: [...selected], source }
    return {
      item: {
        kind: 'txn',
        source,
        key: focusTxn.key,
        description: focusTxn.description,
        accountId: focusTxn.account_id,
        institution: focusTxn.institution,
        category: focusTxn.category,
        status: focusTxn.status,
        txnKind: focusTxn.kind,
        date: focusTxn.date,
      },
      link: `/s/${encodeURIComponent(source)}/transactions/${encodeURIComponent(focusTxn.key)}`,
      selectedCount: selected.size,
      selectedKeys: [...selected],
      source,
    }
  }, [focusTxn, selected, source])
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

  const onFilterAccount = useCallback(
    (accountId: string) => {
      navigate(`/s/${encodeURIComponent(source)}/accounts/${encodeURIComponent(accountId)}`)
    },
    [source]
  )

  if (!txns) {
    return (
      <div className="view view-list">
        <EmptyState icon="receipt" title={error ? 'Could not load transactions' : 'Loading transactions'} delayed={!error}>
          {error ?? 'Reading the ledger…'}
        </EmptyState>
      </div>
    )
  }

  const chips = describeFilters(filters)

  const filterPopover = (
    <Popover open={filterOpen} onOpenChange={(next) => setFilterOpen(next)}>
      <PopoverContent
        anchor={getFilterAnchor()}
        side="bottom"
        align="end"
        sideOffset={6}
        className="filter-pop txn-filter-pop"
        initialFocus="auto"
      >
        <FilterPanel filters={filters} facets={facets} onChange={applyFilters} onClear={clearFilters} />
      </PopoverContent>
    </Popover>
  )

  const list = (
    <div className="list-pane txn-pane">
      <div className="txn-toolbar">
        <div className="txn-toolbar-left">
          <span className="list-toolbar-title">
            Transactions <span className="count">{filtered?.length ?? 0}</span>
          </span>
          <span className="txn-totals" aria-label="Totals per currency">
            {total.length === 0 ? (
              <span className="muted small">No totals</span>
            ) : (
              total.map((t) => (
                <span key={t.currency} className={`total-chip${t.amount.startsWith('-') ? ' neg' : ' pos'}`}>
                  <span className="total-cur">{t.currency}</span>
                  {formatMoney(t.amount, t.currency)}
                </span>
              ))
            )}
          </span>
        </div>
      </div>
      <div className="txn-cols" role="row">
        <span>Date</span>
        <span>Description</span>
        <span className="col-category">Category</span>
        <span className="col-account">Account</span>
        <span className="num">Amount</span>
      </div>
      <VirtualGroupList<Txn>
        groups={groups}
        rowHeight={rowH}
        headerHeight={headerH}
        rowKey={(t) => `txn:${t.key}`}
        ariaLabel="Transactions"
        onViewport={onViewport}
        onScroll={() => save({})}
        empty={
          <EmptyState icon="receipt" title={hasActiveFilters(filters) ? 'No transactions match these filters' : 'No transactions yet'}>
            {hasActiveFilters(filters) ? (
              <button className="btn btn-xs" onClick={clearFilters}>
                Clear all filters
              </button>
            ) : null}
          </EmptyState>
        }
        renderRow={(t) => {
          const neg = t.amount.startsWith('-')
          const origDiffers = t.original_amount !== t.amount || t.original_currency !== t.currency
          const link = `/s/${encodeURIComponent(source)}/transactions/${encodeURIComponent(t.key)}`
          return (
            <Menu
              onAction={(action) => {
                if (action === 'open') openTxn(t.key)
                else if (action === 'peek') app.setPeek({ type: 'txn', source, txn: t, key: `txn:${t.key}` })
                else if (action === 'copy-key') app.copyId(t.key, 'Transaction key')
                else if (action === 'copy-link') app.copyLink(link, 'Transaction link')
                else if (action === 'filter-category') applyFilters({ category: [categoryToken(t.category)] })
                else if (action === 'filter-account') applyFilters({ account: [t.account_id] })
                else if (action === 'select') toggleSelectAt(t.key, 'toggle')
                else if (action === 'account') onFilterAccount(t.account_id)
              }}
            >
              <MenuContextTrigger
                tabIndex={-1}
                className={`row txn-row${cursor === t.key ? ' cursor' : ''}${selected.has(t.key) ? ' selected' : ''}${route.key === t.key ? ' opened' : ''}`}
                data-row-key={filterRowKey(t)}
                onMouseEnter={() => prefetchTxnDetail(source, t.key)}
                onClick={(e: React.MouseEvent) => {
                  if (e.shiftKey) {
                    toggleSelectAt(t.key, 'range')
                    return
                  }
                  if (e.metaKey || e.ctrlKey) {
                    toggleSelectAt(t.key, 'toggle')
                    return
                  }
                  setCursor(t.key)
                  setAnchor(t.key)
                  openTxn(t.key)
                }}
              >
                {selected.has(t.key) && (
                  <span className="row-check">
                    <Icon name="check" size={12} />
                  </span>
                )}
                <span className="txn-date" title={`${t.date} · processed ${t.processed_date}`}>
                  {formatDateString(t.date)}
                </span>
                <span className="txn-desc">
                  {t.status === 'pending' && <span className="pending-dot" title="Pending" />}
                  <span className="txn-desc-text" dir="auto">
                    {t.description || <span className="muted">(no description)</span>}
                  </span>
                  {t.installment && (
                    <span className="badge badge-soft" title={`Installment ${t.installment.number} of ${t.installment.total}`}>
                      {t.installment.number}/{t.installment.total}
                    </span>
                  )}
                  {t.memo && (
                    <span className="txn-memo" dir="auto">
                      {t.memo}
                    </span>
                  )}
                </span>
                <span className="txn-cat col-category">
                  {t.category ? (
                    <span className="badge badge-cat" dir="auto">
                      {categoryLabel(t.category)}
                    </span>
                  ) : (
                    <span className="muted small">Uncategorized</span>
                  )}
                </span>
                <span className="txn-acct col-account">{t.institution}</span>
                <span className={`txn-amount num${neg ? ' neg' : ' pos'}`}>
                  <span>{formatMoney(t.amount, t.currency)}</span>
                  {origDiffers && (
                    <span className="txn-orig" title={`Original ${t.original_amount} ${t.original_currency}`}>
                      {formatMoney(t.original_amount, t.original_currency)}
                    </span>
                  )}
                </span>
              </MenuContextTrigger>
              <MenuContent className="menu">
                <MenuItem value="open" shortcut="enter">
                  <MenuItemIcon>
                    <Icon name="receipt" size={14} />
                  </MenuItemIcon>
                  Open transaction
                </MenuItem>
                <MenuItem value="peek" shortcut="space">
                  <MenuItemIcon>
                    <Icon name="eye" size={14} />
                  </MenuItemIcon>
                  Peek
                </MenuItem>
                <MenuSeparator />
                <MenuItem value="copy-key" shortcut="mod+.">
                  <MenuItemIcon>
                    <Icon name="copy" size={14} />
                  </MenuItemIcon>
                  Copy transaction key
                </MenuItem>
                <MenuItem value="copy-link" shortcut="mod+shift+,">
                  <MenuItemIcon>
                    <Icon name="link" size={14} />
                  </MenuItemIcon>
                  Copy link to transaction
                </MenuItem>
                <MenuSeparator />
                <MenuItem value="filter-category">
                  <MenuItemIcon>
                    <Icon name="filter" size={14} />
                  </MenuItemIcon>
                  Filter by category: {categoryLabel(categoryToken(t.category))}
                </MenuItem>
                <MenuItem value="filter-account">
                  <MenuItemIcon>
                    <Icon name="filter" size={14} />
                  </MenuItemIcon>
                  Filter by account
                </MenuItem>
                <MenuItem value="account">
                  <MenuItemIcon>
                    <Icon name="landmark" size={14} />
                  </MenuItemIcon>
                  Open account
                </MenuItem>
                <MenuItem value="select" shortcut="x">
                  <MenuItemIcon>
                    <Icon name="check" size={14} />
                  </MenuItemIcon>
                  Select transaction
                </MenuItem>
              </MenuContent>
            </Menu>
          )
        }}
      />
      {chips.length === 0 && (
        <div className="list-footer-hint">
          <Kbd keys="j" />
          <Kbd keys="k" />
          <span>navigate</span>
          <Kbd keys="enter" />
          <span>open</span>
          <Kbd keys="shift+j" />
          <span>next</span>
          <Kbd keys="f" />
          <span>filter</span>
          <Kbd keys="shift+v" />
          <span>display</span>
        </div>
      )}
    </div>
  )

  const detail = route.key ? (
    <TransactionDetail
      source={source}
      txn={openTxnObj}
      txnKey={route.key}
      onClose={closeTxn}
      onFilter={(patch) => {
        const next = { ...route.filters, ...patch }
        navigate(routeToUrl({ ...route, key: null, filters: next }), { replace: true })
      }}
      onAccount={onFilterAccount}
    />
  ) : null

  if (isPhone) {
    return (
      <div className="view view-transactions">
        {filterPopover}
        <div className="list-split-mobile">{detail ?? list}</div>
      </div>
    )
  }

  return (
    <div className="view view-transactions">
      {filterPopover}
      {detail ? (
        <Resizable key="split" className="list-split" autoSaveId="itsmine-transactions-split" defaultLayout={[58, 42]}>
          <ResizablePanel id="transactions-list" defaultSize={58} minSize="280px">
            {list}
          </ResizablePanel>
          <ResizableHandle aria-label="Resize transaction detail" className="resize-handle" />
          <ResizablePanel id="transactions-detail" defaultSize={42} minSize="240px">
            {detail}
          </ResizablePanel>
        </Resizable>
      ) : (
        <Resizable key="single" className="list-split" autoSaveId="itsmine-transactions-split">
          <ResizablePanel id="transactions-list">{list}</ResizablePanel>
        </Resizable>
      )}
    </div>
  )
}

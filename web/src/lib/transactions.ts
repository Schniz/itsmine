// Client-side transaction filtering, grouping, totals and facets. Pure functions.
import type { Account, Txn } from './types'
import { monthKeyFromDate, monthLabel } from './format'
import { sumByCurrency } from './decimal'

export type TxnFilters = {
  q: string
  account: string[]
  institution: string[]
  category: string[] // use UNCATEGORIZED for empty category
  status: string[]
  kind: string[]
  currency: string[]
  from: string // YYYY-MM-DD inclusive, '' none
  to: string // YYYY-MM-DD inclusive, '' none
}

export const EMPTY_FILTERS: TxnFilters = {
  q: '',
  account: [],
  institution: [],
  category: [],
  status: [],
  kind: [],
  currency: [],
  from: '',
  to: '',
}

export const UNCATEGORIZED = '__uncategorized__'

export function categoryToken(category: string): string {
  return category === '' ? UNCATEGORIZED : category
}

export function categoryLabel(token: string): string {
  return token === UNCATEGORIZED ? 'Uncategorized' : token
}

export function hasActiveFilters(f: TxnFilters): boolean {
  return Boolean(
    f.q.trim() ||
      f.account.length ||
      f.institution.length ||
      f.category.length ||
      f.status.length ||
      f.kind.length ||
      f.currency.length ||
      f.from ||
      f.to
  )
}

export function activeFilterCount(f: TxnFilters): number {
  return (
    (f.q.trim() ? 1 : 0) +
    f.account.length +
    f.institution.length +
    f.category.length +
    f.status.length +
    f.kind.length +
    f.currency.length +
    (f.from ? 1 : 0) +
    (f.to ? 1 : 0)
  )
}

export function filterTransactions(txns: Txn[], f: TxnFilters): Txn[] {
  const q = f.q.trim().toLowerCase()
  const from = f.from
  const to = f.to
  const account = f.account.length ? new Set(f.account) : null
  const institution = f.institution.length ? new Set(f.institution) : null
  const category = f.category.length ? new Set(f.category) : null
  const status = f.status.length ? new Set(f.status) : null
  const kind = f.kind.length ? new Set(f.kind) : null
  const currency = f.currency.length ? new Set(f.currency) : null

  return txns.filter((t) => {
    if (from && t.date < from) return false
    if (to && t.date > to) return false
    if (account && !account.has(t.account_id)) return false
    if (institution && !institution.has(t.institution)) return false
    if (category && !category.has(categoryToken(t.category))) return false
    if (status && !status.has(t.status)) return false
    if (kind && !kind.has(t.kind)) return false
    if (currency && !currency.has(t.currency)) return false
    if (q) {
      const hay = `${t.description}\n${t.memo}\n${t.category}\n${t.identifier}\n${t.institution}\n${t.account_id}`.toLowerCase()
      if (!hay.includes(q)) return false
    }
    return true
  })
}

export type GroupBy = 'month' | 'account' | 'category' | 'none'

export type TxnGroup = {
  key: string
  label: string
  sublabel: string
  rows: Txn[]
  totals: { currency: string; amount: string }[]
  count: number
}

function toGroup(key: string, label: string, sublabel: string, rows: Txn[]): TxnGroup {
  return { key, label, sublabel, rows, totals: sumByCurrency(rows), count: rows.length }
}

export function groupTransactions(txns: Txn[], groupBy: GroupBy, accounts: Account[]): TxnGroup[] {
  if (groupBy === 'none') {
    if (!txns.length) return []
    return [toGroup('all', 'All transactions', '', txns)]
  }
  const map = new Map<string, Txn[]>()
  for (const t of txns) {
    let key: string
    if (groupBy === 'month') key = monthKeyFromDate(t.date)
    else if (groupBy === 'account') key = t.account_id
    else key = categoryToken(t.category)
    const arr = map.get(key)
    if (arr) arr.push(t)
    else map.set(key, [t])
  }

  const out: TxnGroup[] = []
  for (const [key, rows] of map) {
    if (groupBy === 'month') {
      out.push(toGroup(key, monthLabel(key), '', rows))
    } else if (groupBy === 'account') {
      const acct = accounts.find((a) => a.id === key)
      const label = acct ? `${acct.institution} · ${acct.id}` : rows[0]?.institution || key
      out.push(toGroup(key, label, acct?.currency ?? '', rows))
    } else {
      out.push(toGroup(key, categoryLabel(key), '', rows))
    }
  }

  if (groupBy === 'month') {
    out.sort((a, b) => b.key.localeCompare(a.key))
  } else if (groupBy === 'account') {
    const newest = (g: TxnGroup) => g.rows.reduce((m, r) => (r.date > m ? r.date : m), '')
    out.sort((a, b) => newest(b).localeCompare(newest(a)) || a.label.localeCompare(b.label))
  } else if (groupBy === 'category') {
    out.sort((a, b) => {
      if (a.key === UNCATEGORIZED) return 1
      if (b.key === UNCATEGORIZED) return -1
      return a.label.localeCompare(b.label)
    })
  }
  return out
}

export function transactionFacets(txns: Txn[]): {
  categories: string[]
  accounts: { id: string; label: string }[]
  institutions: string[]
  currencies: string[]
} {
  const cats = new Set<string>()
  const accts = new Map<string, string>()
  const insts = new Set<string>()
  const curs = new Set<string>()
  for (const t of txns) {
    cats.add(categoryToken(t.category))
    accts.set(t.account_id, `${t.institution} · ${t.account_id}`)
    insts.add(t.institution)
    curs.add(t.currency)
  }
  const categories = [...cats].sort((a, b) => {
    if (a === UNCATEGORIZED) return 1
    if (b === UNCATEGORIZED) return -1
    return a.localeCompare(b)
  })
  return {
    categories,
    accounts: [...accts.entries()].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label)),
    institutions: [...insts].sort(),
    currencies: [...curs].sort(),
  }
}

export function uniqueCategories(txns: Txn[]): string[] {
  return transactionFacets(txns).categories
}

/** Human summary of active filters for chips and command labels. */
export function describeFilters(f: TxnFilters): { id: keyof TxnFilters; label: string; value: string; remove: (f: TxnFilters) => TxnFilters }[] {
  const chips: { id: keyof TxnFilters; label: string; value: string; remove: (f: TxnFilters) => TxnFilters }[] = []
  if (f.q.trim()) {
    const q = f.q.trim()
    chips.push({ id: 'q', label: 'Search', value: q, remove: (x) => ({ ...x, q: '' }) })
  }
  const multi: (keyof TxnFilters)[] = ['account', 'institution', 'category', 'status', 'kind', 'currency']
  for (const k of multi) {
    const arr = f[k] as string[]
    for (const v of arr) {
      const label =
        k === 'category' ? 'Category' : k === 'account' ? 'Account' : k === 'institution' ? 'Institution' : k === 'status' ? 'Status' : k === 'kind' ? 'Kind' : 'Currency'
      const shown = k === 'category' ? categoryLabel(v) : v
      chips.push({
        id: k,
        label,
        value: shown,
        remove: (x) => ({ ...x, [k]: (x[k] as string[]).filter((e) => e !== v) }),
      })
    }
  }
  if (f.from) {
    const v = f.from
    chips.push({ id: 'from', label: 'From', value: v, remove: (x) => ({ ...x, from: '' }) })
  }
  if (f.to) {
    const v = f.to
    chips.push({ id: 'to', label: 'To', value: v, remove: (x) => ({ ...x, to: '' }) })
  }
  return chips
}

import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { Icon } from '../icons'
import { getTxnDetail } from '../lib/detailCache'
import { formatMoney } from '../lib/decimal'
import { formatDateString, formatLongDateString } from '../lib/format'
import { navigate } from '../lib/router'
import { categoryLabel, EMPTY_FILTERS, type TxnFilters } from '../lib/transactions'
import type { Txn, TxnDetail as TxnDetailType } from '../lib/types'

export function TransactionDetail({
  source,
  txn,
  txnKey,
  onClose,
  onFilter,
  onAccount,
}: {
  source: string
  txn: Txn | null
  txnKey: string
  onClose: () => void
  onFilter: (patch: Partial<TxnFilters>) => void
  onAccount: (id: string) => void
}) {
  const app = useApp()
  const [detail, setDetail] = useState<TxnDetailType | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    setDetail(null)
    setErr(null)
    getTxnDetail(source, txnKey)
      .then((d) => {
        if (alive) setDetail(d)
      })
      .catch((e: Error) => {
        if (alive) setErr(e.message || 'Failed to load raw transaction')
      })
    return () => {
      alive = false
    }
  }, [source, txnKey, tick])

  if (!txn) {
    return (
      <div className="detail-panel">
        <div className="detail-head">
          <div className="detail-title-row">
            <button className="icon-btn mobile-back" aria-label="Back to transactions" onClick={onClose}>
              <Icon name="chevronLeft" size={18} />
            </button>
            <span className="detail-title">Transaction</span>
          </div>
          <button className="icon-btn detail-close" aria-label="Close transaction" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>
        <div className="detail-body">
          <div className="empty-state delayed-fade">
            <div className="empty-title">Transaction not in memory</div>
            <div className="empty-body mono small">{txnKey}</div>
          </div>
        </div>
      </div>
    )
  }

  const link = `/s/${encodeURIComponent(source)}/transactions/${encodeURIComponent(txn.key)}`
  const neg = txn.amount.startsWith('-')
  const originalDiffers =
    txn.original_amount !== txn.amount || txn.original_currency !== txn.currency
  const rawText = detail?.raw
    ? (() => {
        try {
          return JSON.stringify(JSON.parse(detail.raw), null, 2)
        } catch {
          return detail.raw
        }
      })()
    : null

  return (
    <div className="detail-panel">
      <div className="detail-head">
        <div className="detail-title-row">
          <button className="icon-btn mobile-back" aria-label="Back to transactions" onClick={onClose}>
            <Icon name="chevronLeft" size={18} />
          </button>
          <span className="detail-title">Transaction</span>
          <span className="mono muted small" title={txn.key}>
            {txn.key}
          </span>
        </div>
        <div className="detail-head-actions">
          <button className="icon-btn" aria-label="Copy transaction key" title="Copy key (⌘.)" onClick={() => app.copyId(txn.key, 'Transaction key')}>
            <Icon name="copy" size={14} />
          </button>
          <button className="icon-btn" aria-label="Copy link" title="Copy link (⌘⇧,)" onClick={() => app.copyLink(link, 'Transaction link')}>
            <Icon name="link" size={14} />
          </button>
          <button className="icon-btn detail-close" aria-label="Close transaction" title="Back (Esc)" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>
      </div>
      <div className="detail-body">
        <div className="txn-detail-head">
          <div className="txn-detail-desc" dir="auto">
            {txn.description || '(no description)'}
          </div>
          <div className={`txn-detail-amount big-amount${neg ? ' neg' : ' pos'}`}>{formatMoney(txn.amount, txn.currency)}</div>
          {originalDiffers && (
            <div className="muted small">
              Original: {formatMoney(txn.original_amount, txn.original_currency)} ({txn.original_amount} {txn.original_currency})
            </div>
          )}
        </div>

        <dl className="props">
          <dt>Date</dt>
          <dd>
            <div>{formatLongDateString(txn.date)}</div>
            <div className="mono muted small">{txn.date}</div>
          </dd>
          <dt>Processed</dt>
          <dd>
            <div>{formatLongDateString(txn.processed_date)}</div>
            <div className="mono muted small">{txn.processed_date}</div>
          </dd>
          <dt>Status</dt>
          <dd>
            <span className={`badge${txn.status === 'pending' ? ' badge-warn' : ' badge-ok'}`}>{txn.status}</span>
          </dd>
          <dt>Kind</dt>
          <dd>
            <code>{txn.kind}</code>
            {txn.installment && (
              <span className="muted small">
                {' '}
                · installment {txn.installment.number} of {txn.installment.total}
              </span>
            )}
          </dd>
          <dt>Amount</dt>
          <dd>
            <div className={neg ? 'neg' : 'pos'}>
              {txn.amount} {txn.currency}
            </div>
            <div className="muted small">{formatMoney(txn.amount, txn.currency)}</div>
          </dd>
          <dt>Original</dt>
          <dd>
            <div>
              {txn.original_amount} {txn.original_currency}
            </div>
            <div className="muted small">{formatMoney(txn.original_amount, txn.original_currency)}</div>
          </dd>
          <dt>Category</dt>
          <dd>
            {txn.category ? <span className="badge badge-soft">{categoryLabel(txn.category)}</span> : <span className="muted">Uncategorized</span>}
          </dd>
          <dt>Account</dt>
          <dd>
            <div>{txn.institution}</div>
            <button className="link-btn mono" onClick={() => onAccount(txn.account_id)} title="Open account">
              {txn.account_id}
            </button>
          </dd>
          <dt>Identifier</dt>
          <dd className="mono">{txn.identifier || <span className="muted">—</span>}</dd>
          <dt>Memo</dt>
          <dd dir="auto">{txn.memo || <span className="muted">—</span>}</dd>
          <dt>Key</dt>
          <dd className="mono">{txn.key}</dd>
        </dl>

        <div className="detail-media-actions wrap">
          <button className="btn btn-xs" onClick={() => onFilter({ category: [txn.category === '' ? '__uncategorized__' : txn.category] })}>
            <Icon name="filter" size={11} /> Filter by category
          </button>
          <button className="btn btn-xs" onClick={() => onFilter({ account: [txn.account_id] })}>
            <Icon name="filter" size={11} /> Filter by account
          </button>
          <button className="btn btn-xs" onClick={() => onFilter({ institution: [txn.institution] })}>
            <Icon name="filter" size={11} /> Filter by institution
          </button>
          {txn.category && (
            <button
              className="btn btn-xs"
              onClick={() =>
                navigate(
                  `/s/${encodeURIComponent(source)}/transactions?` +
                    new URLSearchParams({ category: txn.category, group: 'none' }).toString()
                )
              }
            >
              <Icon name="receipt" size={11} /> Same category
            </button>
          )}
        </div>

        <section className="detail-section">
          <h4>Raw source JSON</h4>
          {rawText ? (
            <>
              <div className="hex-actions">
                <button className="btn btn-xs" onClick={() => app.copyText(rawText, 'Raw JSON')}>
                  <Icon name="copy" size={11} /> Copy JSON
                </button>
              </div>
              <pre className="raw-json" tabIndex={0}>
                {rawText}
              </pre>
            </>
          ) : err ? (
            <div className="small">
              <span className="error-text">{err}</span>{' '}
              <button className="btn btn-xs" onClick={() => setTick((t) => t + 1)}>
                Retry
              </button>
            </div>
          ) : (
            <div className="muted small delayed-fade">Reading raw transaction…</div>
          )}
        </section>
      </div>
    </div>
  )
}

export { formatDateString, EMPTY_FILTERS }

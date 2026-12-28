import { useMemo, useState } from 'react'
import { formatDate, formatDateTime } from '../lib/format'
import { currencySymbol, decimalToNumber, formatMoney as fmtMoney, groupDigits, parseDecimal } from '../lib/decimal'
import type { Balance } from '../lib/types'

export function compactMoney(amount: string, currency: string): string {
  const p = parseDecimal(amount)
  if (!p) return amount
  return `${p.negative ? '-' : ''}${currencySymbol(currency)}${groupDigits(p.int)}`
}

export function BalanceChart({ balances, currency }: { balances: Balance[]; currency: string }) {
  const [hover, setHover] = useState<number | null>(null)

  const points = useMemo(() => {
    const ordered = [...balances].sort((a, b) => a.read_at_s - b.read_at_s)
    return ordered.map((b) => ({ ...b, value: decimalToNumber(b.amount) }))
  }, [balances])

  const W = 340
  const H = 150
  const PAD = { l: 56, r: 12, t: 12, b: 24 }

  if (!points.length) {
    return <div className="chart-empty muted small">No balance history recorded for this account.</div>
  }

  const values = points.map((p) => p.value)
  let min = Math.min(...values)
  let max = Math.max(...values)
  if (min === max) {
    const pad = Math.max(1, Math.abs(min) * 0.05)
    min -= pad
    max += pad
  } else {
    const pad = (max - min) * 0.08
    min -= pad
    max += pad
  }
  const t0 = points[0]!.read_at_s
  const t1 = points[points.length - 1]!.read_at_s
  const span = Math.max(1, t1 - t0)
  const x = (t: number) => PAD.l + ((t - t0) / span) * (W - PAD.l - PAD.r)
  const y = (v: number) => PAD.t + (1 - (v - min) / (max - min)) * (H - PAD.t - PAD.b)

  const xy = points.map((p, i) => ({
    x: points.length === 1 ? PAD.l + (W - PAD.l - PAD.r) / 2 : x(p.read_at_s),
    y: y(p.value),
    p,
    i,
  }))

  // Step-after path looks like balances: flat between reads, jumps at each read.
  let line = `M ${xy[0]!.x.toFixed(1)} ${xy[0]!.y.toFixed(1)}`
  for (let i = 1; i < xy.length; i++) {
    const cur = xy[i]!
    line += ` H ${cur.x.toFixed(1)} V ${cur.y.toFixed(1)}`
  }
  const area = `${line} L ${xy[xy.length - 1]!.x.toFixed(1)} ${(H - PAD.b).toFixed(1)} L ${xy[0]!.x.toFixed(1)} ${(H - PAD.b).toFixed(1)} Z`

  const hovered = hover != null ? xy[hover] : null
  const gridTicks = [max, (max + min) / 2, min]

  return (
    <div className="balance-chart">
      <div className="chart-readout">
        {hovered ? (
          <>
            <strong>{fmtMoney(hovered.p.amount, hovered.p.currency)}</strong>
            <span className="muted small">
              {' '}
              · {formatDateTime(hovered.p.read_at_s)}
              {hovered.p.stated_date ? ` · stated ${hovered.p.stated_date}` : ''}
            </span>
          </>
        ) : (
          <span className="muted small">
            {points.length} balance {points.length === 1 ? 'snapshot' : 'snapshots'} · {formatDate(t0)}
            {points.length > 1 ? ` → ${formatDate(t1)}` : ''}
          </span>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" role="img" aria-label="Balance history chart" preserveAspectRatio="xMidYMid meet">
        <defs>
          <linearGradient id="balance-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {gridTicks.map((tick, i) => (
          <g key={i}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(tick)} y2={y(tick)} className="chart-grid" />
            <text x={PAD.l - 6} y={y(tick) + 3} textAnchor="end" className="chart-axis">
              {compactMoney(Number.isInteger(tick) ? String(tick) : tick.toFixed(2), currency)}
            </text>
          </g>
        ))}
        {xy.length > 1 && <path d={area} fill="url(#balance-area)" />}
        <path d={line} className="chart-line" fill="none" />
        {xy.map((pt) => (
          <circle
            key={pt.i}
            cx={pt.x}
            cy={pt.y}
            r={hover === pt.i ? 4 : 2.2}
            className={`chart-dot${hover === pt.i ? ' active' : ''}`}
            onMouseEnter={() => setHover(pt.i)}
            onMouseLeave={() => setHover(null)}
          >
            <title>{`${fmtMoney(pt.p.amount, pt.p.currency)} · ${new Date(pt.p.read_at_s * 1000).toISOString()}`}</title>
          </circle>
        ))}
        <text x={PAD.l} y={H - 6} className="chart-axis" textAnchor="start">
          {formatDate(t0)}
        </text>
        {points.length > 1 && (
          <text x={W - PAD.r} y={H - 6} className="chart-axis" textAnchor="end">
            {formatDate(t1)}
          </text>
        )}
      </svg>
      <details className="chart-table-details">
        <summary>Balance history ({balances.length})</summary>
        <table className="mini-table">
          <thead>
            <tr>
              <th>Read at</th>
              <th className="num">Balance</th>
              <th>Stated date</th>
            </tr>
          </thead>
          <tbody>
            {balances.map((b, i) => (
              <tr key={`${b.read_at_s}:${i}`}>
                <td>{formatDateTime(b.read_at_s)}</td>
                <td className="num">{fmtMoney(b.amount, b.currency)}</td>
                <td>{b.stated_date ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}

// Exact decimal string arithmetic for money. Never uses float math for sums.

export type DecimalParts = { negative: boolean; int: string; frac: string }

export function parseDecimal(input: string): DecimalParts | null {
  const s = input.trim()
  const m = /^([+-])?(\d+)(?:\.(\d+))?$/.exec(s)
  if (!m) return null
  const negative = m[1] === '-'
  const int = m[2]!.replace(/^0+(?=\d)/, '')
  const frac = (m[3] ?? '').replace(/0+$/, '')
  const zero = /^0+$/.test(int) && /^0*$/.test(m[3] ?? '')
  return { negative: negative && !zero, int, frac }
}

function normalizeZeros(int: string, frac: string): { int: string; frac: string } {
  const i = int.replace(/^0+(?=\d)/, '') || '0'
  const f = frac.replace(/0+$/, '')
  return { int: i, frac: f }
}

function addAbs(a: DecimalParts, b: DecimalParts): DecimalParts {
  const len = Math.max(a.frac.length, b.frac.length)
  const ai = BigInt(a.int + a.frac.padEnd(len, '0'))
  const bi = BigInt(b.int + b.frac.padEnd(len, '0'))
  const sum = (ai + bi).toString().padStart(len + 1, '0')
  const intPart = sum.slice(0, sum.length - len).replace(/^0+(?=\d)/, '')
  const fracPart = len ? sum.slice(sum.length - len).replace(/0+$/, '') : ''
  return { negative: false, int: intPart, frac: fracPart }
}

// |a| >= |b|
function subAbs(a: DecimalParts, b: DecimalParts): DecimalParts {
  const len = Math.max(a.frac.length, b.frac.length)
  const ai = BigInt(a.int + a.frac.padEnd(len, '0'))
  const bi = BigInt(b.int + b.frac.padEnd(len, '0'))
  const diff = (ai - bi).toString().padStart(len + 1, '0')
  const intPart = diff.slice(0, diff.length - len).replace(/^0+(?=\d)/, '')
  const fracPart = len ? diff.slice(diff.length - len).replace(/0+$/, '') : ''
  const zero = intPart === '0' && fracPart === ''
  return { negative: !zero, int: intPart, frac: fracPart }
}

function cmpAbs(a: DecimalParts, b: DecimalParts): number {
  const len = Math.max(a.frac.length, b.frac.length)
  const ai = BigInt(a.int + a.frac.padEnd(len, '0'))
  const bi = BigInt(b.int + b.frac.padEnd(len, '0'))
  return ai < bi ? -1 : ai > bi ? 1 : 0
}

export function addDecimals(a: string, b: string): string {
  const pa = parseDecimal(a)
  const pb = parseDecimal(b)
  if (!pa || !pb) return !pa && !pb ? '0' : pa ? a : b
  let res: DecimalParts
  if (pa.negative === pb.negative) {
    res = addAbs(pa, pb)
    res.negative = pa.negative
    if (res.int === '0' && res.frac === '') res.negative = false
  } else {
    const c = cmpAbs(pa, pb)
    if (c === 0) return '0'
    res = c > 0 ? subAbs(pa, pb) : subAbs(pb, pa)
    res.negative = c > 0 ? pa.negative : pb.negative
  }
  return decimalToString(res)
}

export function decimalToString(d: DecimalParts): string {
  const { int, frac } = normalizeZeros(d.int, d.frac)
  const zero = int === '0' && frac === ''
  return (d.negative && !zero ? '-' : '') + int + (frac ? '.' + frac : '')
}

export function sumDecimals(values: string[]): string {
  let acc = '0'
  for (const v of values) acc = addDecimals(acc, v)
  return acc
}

export function sumByCurrency(rows: { amount: string; currency: string }[]): { currency: string; amount: string }[] {
  const map = new Map<string, string>()
  for (const r of rows) {
    const cur = r.currency || '???'
    map.set(cur, addDecimals(map.get(cur) ?? '0', r.amount))
  }
  return [...map.entries()]
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) => a.currency.localeCompare(b.currency))
}

const SYMBOLS: Record<string, string> = {
  ILS: '₪',
  USD: '$',
  EUR: '€',
  GBP: '£',
  JPY: '¥',
  CHF: 'CHF ',
  CAD: 'CA$',
  AUD: 'A$',
  RON: 'lei ',
}

export function currencySymbol(currency: string): string {
  return SYMBOLS[currency] ?? `${currency || '???'} `
}

/** Exact grouping of an integer part with commas. */
export function groupDigits(int: string): string {
  const s = int.replace(/^0+(?=\d)/, '')
  let out = ''
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ','
    out += s[i]
  }
  return out
}

/** Format a decimal string with a currency symbol, keeping at least `minFrac` decimals. */
export function formatMoney(amount: string, currency: string, minFrac = 2): string {
  const p = parseDecimal(amount)
  if (!p) return `${amount} ${currency}`.trim()
  const frac = p.frac.padEnd(minFrac, '0')
  const sign = p.negative ? '-' : ''
  return `${sign}${currencySymbol(currency)}${groupDigits(p.int)}${frac ? '.' + frac : ''}`
}

export function formatSignedMoney(amount: string, currency: string): string {
  const p = parseDecimal(amount)
  if (!p) return formatMoney(amount, currency)
  const s = formatMoney(amount, currency)
  return p.negative ? s : '+' + s
}

/** Numeric value for chart positioning only (display, not accounting). */
export function decimalToNumber(amount: string): number {
  const p = parseDecimal(amount)
  if (!p) return 0
  const n = Number(p.int + (p.frac ? '.' + p.frac : ''))
  return p.negative ? -n : n
}

export function absDecimal(amount: string): string {
  const p = parseDecimal(amount)
  if (!p) return amount
  return decimalToString({ ...p, negative: false })
}

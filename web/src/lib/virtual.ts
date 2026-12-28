// Layout math for fixed-height grouped virtual lists. Pure functions.

export type LayoutGroup<T> = {
  key: string
  rows: T[]
}

export type GroupLayout = {
  key: string
  top: number
  height: number
  headerHeight: number
  bodyTop: number
  rowsHeight: number
}

export function layoutGroups<T>(
  groups: LayoutGroup<T>[],
  rowHeight: number,
  headerHeight: number,
  hasHeader: (key: string) => boolean = () => true
): { layouts: GroupLayout[]; totalHeight: number } {
  const layouts: GroupLayout[] = []
  let y = 0
  for (const g of groups) {
    const hh = hasHeader(g.key) ? headerHeight : 0
    const rowsHeight = g.rows.length * rowHeight
    layouts.push({ key: g.key, top: y, height: hh + rowsHeight, headerHeight: hh, bodyTop: y + hh, rowsHeight })
    y += hh + rowsHeight
  }
  return { layouts, totalHeight: y }
}

export type VisibleGroup<T> = {
  layout: GroupLayout
  rowStart: number
  rowEnd: number
  rows: { row: T; index: number; y: number }[]
}

/** Decide which groups and rows to render for a scroll window. */
export function visibleWindow<T>(
  groups: LayoutGroup<T>[],
  layouts: GroupLayout[],
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  overscan: number
): VisibleGroup<T>[] {
  const top = scrollTop - overscan
  const bottom = scrollTop + viewportHeight + overscan
  const out: VisibleGroup<T>[] = []
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]!
    const l = layouts[i]!
    if (l.top + l.height < top || l.top > bottom) continue
    if (!g.rows.length) {
      out.push({ layout: l, rowStart: 0, rowEnd: 0, rows: [] })
      continue
    }
    const rel = Math.max(0, top - l.bodyTop)
    const relEnd = Math.min(l.rowsHeight, bottom - l.bodyTop)
    const rowStart = Math.max(0, Math.floor(rel / rowHeight))
    const rowEnd = Math.min(g.rows.length, Math.ceil(relEnd / rowHeight))
    const rows: { row: T; index: number; y: number }[] = []
    for (let r = rowStart; r < rowEnd; r++) {
      rows.push({ row: g.rows[r]!, index: r, y: r * rowHeight })
    }
    out.push({ layout: l, rowStart, rowEnd, rows })
  }
  return out
}

/** Y offset of a row inside the whole scroll content. */
export function computeRowTop<T>(
  groups: LayoutGroup<T>[],
  rowKey: (row: T, groupKey: string) => string,
  targetKey: string,
  rowHeight: number,
  headerHeight: number,
  hasHeader: (key: string) => boolean = () => true
): number | null {
  const { layouts } = layoutGroups(groups, rowHeight, headerHeight, hasHeader)
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]!
    const l = layouts[i]!
    for (let r = 0; r < g.rows.length; r++) {
      if (rowKey(g.rows[r]!, g.key) === targetKey) {
        return l.bodyTop + r * rowHeight
      }
    }
  }
  return null
}

/** New scrollTop that brings a row into view, or null when it is already visible. */
export function ensureScrollForRow(
  scrollTop: number,
  viewportHeight: number,
  rowTop: number,
  rowHeight: number,
  stickyHeaderHeight: number,
  padding = 32
): number | null {
  const visibleTop = scrollTop + stickyHeaderHeight
  const visibleBottom = scrollTop + viewportHeight
  if (rowTop < visibleTop + 4) {
    return Math.max(0, rowTop - stickyHeaderHeight - padding)
  }
  if (rowTop + rowHeight > visibleBottom - 4) {
    return Math.max(0, rowTop + rowHeight - viewportHeight + padding)
  }
  return null
}

/** Index of the first row at or after a scrollTop (for infinite scroll triggers). */
export function reachedEnd(scrollTop: number, viewportHeight: number, totalHeight: number, threshold = 600): boolean {
  return scrollTop + viewportHeight >= totalHeight - threshold
}

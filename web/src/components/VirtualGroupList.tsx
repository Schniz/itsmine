// Grouped fixed-height virtual list with sticky headers. Renders only what is near the viewport.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { layoutGroups, visibleWindow, type LayoutGroup } from '../lib/virtual'

export type VGroup<T> = {
  key: string
  label?: ReactNode
  rows: T[]
  hideHeader?: boolean
}

type Props<T> = {
  groups: VGroup<T>[]
  rowHeight: number
  headerHeight?: number
  rowKey: (row: T, groupKey: string) => string
  renderRow: (row: T, info: { groupKey: string; indexInGroup: number; index: number }) => ReactNode
  className?: string
  ariaLabel?: string
  /** Called with the current scrollTop when scrolling settles. */
  onScroll?: (scrollTop: number) => void
  /** Called when the viewport is within 500px of the bottom. */
  onReachEnd?: () => void
  /** Called with viewport height / scroll top so views can restore or scroll to rows. */
  onViewport?: (el: HTMLDivElement) => void
  empty?: ReactNode
  overscan?: number
  /** Initial scroll position (only applied once when mounted). */
  initialScrollTop?: number
}

export function VirtualGroupList<T>({
  groups,
  rowHeight,
  headerHeight = 32,
  rowKey,
  renderRow,
  className,
  ariaLabel,
  onScroll,
  onReachEnd,
  onViewport,
  empty,
  overscan = 700,
  initialScrollTop,
}: Props<T>) {
  const ref = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(initialScrollTop ?? 0)
  const [viewport, setViewport] = useState(600)
  const raf = useRef<number | null>(null)
  const scrollTopRef = useRef(scrollTop)
  scrollTopRef.current = scrollTop
  const onScrollRef = useRef(onScroll)
  onScrollRef.current = onScroll
  const onReachEndRef = useRef(onReachEnd)
  onReachEndRef.current = onReachEnd

  const layouts = useMemo(() => {
    const simple: LayoutGroup<T>[] = groups.map((g) => ({ key: g.key, rows: g.rows }))
    const withHeader = new Map(groups.map((g) => [g.key, g.label != null && !g.hideHeader]))
    return layoutGroups(simple, rowHeight, headerHeight, (k) => withHeader.get(k) ?? false)
  }, [groups, rowHeight, headerHeight])

  const visible = useMemo(
    () => visibleWindow(groups, layouts.layouts, scrollTop, viewport, rowHeight, overscan),
    [groups, layouts, scrollTop, viewport, rowHeight, overscan]
  )

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    onViewport?.(el)
  }, [onViewport])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    setViewport(el.clientHeight)
    const ro = new ResizeObserver(() => {
      setViewport(el.clientHeight)
      setScrollTop(el.scrollTop)
    })
    ro.observe(el)
    if (initialScrollTop != null) {
      el.scrollTop = initialScrollTop
      setScrollTop(initialScrollTop)
    }
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleScroll = () => {
    const el = ref.current
    if (!el) return
    if (raf.current != null) return
    raf.current = requestAnimationFrame(() => {
      raf.current = null
      if (!ref.current) return
      const st = ref.current.scrollTop
      setScrollTop(st)
      onScrollRef.current?.(st)
      const nearEnd = st + ref.current.clientHeight >= layouts.totalHeight - 500
      if (nearEnd) onReachEndRef.current?.()
    })
  }

  const totalHeight = layouts.totalHeight

  return (
    <div
      ref={ref}
      className={`vlist${className ? ' ' + className : ''}`}
      role="list"
      aria-label={ariaLabel}
      onScroll={handleScroll}
    >
      {groups.every((g) => g.rows.length === 0) ? (
        <div className="vlist-empty">{empty}</div>
      ) : (
        <div className="vlist-content" style={{ height: totalHeight }}>
          {visible.map((vg) => {
            const g = groups.find((x) => x.key === vg.layout.key)!
            const hasH = vg.layout.headerHeight > 0
            return (
              <section
                key={vg.layout.key}
                className="vgroup"
                style={{ position: 'absolute', top: vg.layout.top, left: 0, right: 0, height: vg.layout.height }}
                aria-label={typeof g.label === 'string' ? g.label : undefined}
              >
                {hasH && (
                  <div className="vgroup-header" style={{ height: vg.layout.headerHeight }}>
                    {g.label}
                  </div>
                )}
                <div className="vgroup-body" style={{ height: vg.layout.rowsHeight, position: 'relative' }}>
                  {vg.rows.map(({ row, index, y }) => {
                    const key = rowKey(row, g.key)
                    return (
                      <div
                        key={key}
                        className="vrow"
                        data-row-key={key}
                        role="listitem"
                        style={{
                          position: 'absolute',
                          top: y,
                          left: 0,
                          right: 0,
                          height: rowHeight,
                        }}
                      >
                        {renderRow(row, { groupKey: g.key, indexInGroup: index, index: index })}
                      </div>
                    )
                  })}
                </div>
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}

// Bridge between the top bar's Filter button and whichever view can open its filter panel.
let opener: (() => void) | null = null
let anchor: Element | null = null

export function setFilterOpener(fn: (() => void) | null) {
  opener = fn
}

export function hasFilterOpener(): boolean {
  return opener !== null
}

export function openViewFilter(): boolean {
  if (!opener) return false
  opener()
  return true
}

/** The top bar Filter button, used as the anchor for each view's filter popover. */
export function setFilterAnchor(el: Element | null) {
  anchor = el
}

export function getFilterAnchor(): Element | null {
  return anchor
}

// "enter/o open" with "o then X" chords. Views register what Enter would do; the chord handler in App
// calls it when "o" is pressed and no second key follows.

let opener: (() => void) | null = null

export function setOpenFocused(fn: (() => void) | null) {
  opener = fn
}

export function openFocusedNow(): boolean {
  if (!opener) return false
  opener()
  return true
}

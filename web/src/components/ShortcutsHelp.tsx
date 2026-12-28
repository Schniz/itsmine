import { Dialog, DialogBackdrop, DialogContent, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog'
import { formatShortcut } from '@ui-sdk/react/shortcuts'
import { SHORTCUT_SECTIONS } from '../lib/shortcuts'
import { Icon } from '../icons'

export function ShortcutsHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <DialogBackdrop className="dialog-backdrop" />
      <DialogContent className="help-dialog" initialFocus="content">
        <div className="help-head">
          <div>
            <DialogTitle className="help-title">Keyboard shortcuts</DialogTitle>
            <DialogDescription className="help-desc">
              Every action is also in the command menu with <span className="kbd">⌘K</span>.
            </DialogDescription>
          </div>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={15} />
          </button>
        </div>
        <div className="help-body">
          {SHORTCUT_SECTIONS.map((section) => (
            <section key={section.title} className="help-section">
              <h3>{section.title}</h3>
              <ul>
                {section.entries.map((entry) => (
                  <li key={entry.keys + entry.description}>
                    <span className="help-desc-text">{entry.description}</span>
                    <span className="help-keys">
                      {entry.keys.split(' then ').map((step, si) => (
                        <span key={si} className="help-step">
                          {si > 0 && <span className="help-then">then</span>}
                          {formatShortcut(step)
                            .replace(/[\u2066\u2067\u2068\u2069]/g, '')
                            .split(' ')
                            .filter(Boolean)
                            .map((part, i) => (
                              <kbd key={i} className="kbd">
                                {part}
                              </kbd>
                            ))}
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

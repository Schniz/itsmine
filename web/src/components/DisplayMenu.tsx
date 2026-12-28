import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroupLabel,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from '@ui-sdk/react/menu'
import { useApp, type ThemePref } from '../context'
import { Icon } from '../icons'
import { navigate, routeToUrl, useRoute } from '../lib/router'
import type { GroupBy } from '../lib/transactions'

export function DisplayMenu() {
  const app = useApp()
  const route = useRoute()

  const setGroup = (g: GroupBy) => {
    if (route.view !== 'transactions') return
    navigate(routeToUrl({ ...route, group: g }), { replace: true })
  }

  return (
    <Menu>
      <MenuTrigger className="icon-btn topbar-icon" shortcut="shift+v" aria-label="Display options">
        <Icon name="sliders" size={15} />
      </MenuTrigger>
      <MenuContent side="bottom" align="end" sideOffset={6} className="menu menu-display">
        <MenuRadioGroup name="theme" value={app.theme} onValueChange={(v) => app.setTheme(v as ThemePref)}>
          <MenuGroupLabel>Theme</MenuGroupLabel>
          {(['dark', 'light', 'system'] as ThemePref[]).map((t) => (
            <MenuRadioItem key={t} value={t} label={t[0]!.toUpperCase() + t.slice(1)}>
              <MenuItemIndicator keepMounted>
                <Icon name="check" size={14} />
              </MenuItemIndicator>
              {t[0]!.toUpperCase() + t.slice(1)}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuRadioGroup
          name="density"
          value={app.display.density}
          onValueChange={(v) => app.setDisplay({ density: v as 'comfortable' | 'compact' })}
        >
          <MenuGroupLabel>Density</MenuGroupLabel>
          <MenuRadioItem value="comfortable" label="Comfortable">
            <MenuItemIndicator keepMounted>
              <Icon name="check" size={14} />
            </MenuItemIndicator>
            Comfortable
          </MenuRadioItem>
          <MenuRadioItem value="compact" label="Compact">
            <MenuItemIndicator keepMounted>
              <Icon name="check" size={14} />
            </MenuItemIndicator>
            Compact
          </MenuRadioItem>
        </MenuRadioGroup>
        {route.view === 'transactions' && (
          <>
            <MenuSeparator />
            <MenuRadioGroup name="txnGroup" value={route.group} onValueChange={(v) => setGroup(v as GroupBy)}>
              <MenuGroupLabel>Group transactions</MenuGroupLabel>
              {(
                [
                  ['month', 'By month'],
                  ['account', 'By account'],
                  ['category', 'By category'],
                  ['none', 'No grouping'],
                ] as const
              ).map(([value, label]) => (
                <MenuRadioItem key={value} value={value} label={label}>
                  <MenuItemIndicator keepMounted>
                    <Icon name="check" size={14} />
                  </MenuItemIndicator>
                  {label}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </>
        )}
        {(route.view === 'chats' || route.view === 'chat') && (
          <>
            <MenuSeparator />
            <MenuRadioGroup
              name="chatGroup"
              value={app.display.chatGroup}
              onValueChange={(v) => app.setDisplay({ chatGroup: v as 'recency' | 'none' })}
            >
              <MenuGroupLabel>Group chats</MenuGroupLabel>
              <MenuRadioItem value="recency" label="By recency">
                <MenuItemIndicator keepMounted>
                  <Icon name="check" size={14} />
                </MenuItemIndicator>
                By recency
              </MenuRadioItem>
              <MenuRadioItem value="none" label="No grouping">
                <MenuItemIndicator keepMounted>
                  <Icon name="check" size={14} />
                </MenuItemIndicator>
                No grouping
              </MenuRadioItem>
            </MenuRadioGroup>
            <MenuSeparator />
            <MenuCheckboxItem
              value="previews"
              checked={app.display.previews}
              onCheckedChange={(checked) => app.setDisplay({ previews: checked })}
            >
              <MenuItemIndicator keepMounted>
                <Icon name="check" size={14} />
              </MenuItemIndicator>
              Show message previews
            </MenuCheckboxItem>
          </>
        )}
      </MenuContent>
    </Menu>
  )
}

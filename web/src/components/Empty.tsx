import type { ReactNode } from 'react'
import { Icon, type IconName } from '../icons'

export function EmptyState({
  icon,
  title,
  children,
  delayed = false,
}: {
  icon?: IconName
  title: string
  children?: ReactNode
  delayed?: boolean
}) {
  return (
    <div className={`empty-state${delayed ? ' delayed-fade' : ''}`}>
      {icon && (
        <div className="empty-icon">
          <Icon name={icon} size={20} />
        </div>
      )}
      <div className="empty-title">{title}</div>
      {children && <div className="empty-body">{children}</div>}
    </div>
  )
}

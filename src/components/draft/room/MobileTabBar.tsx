'use client'

import { memo } from 'react'
import { LayoutGrid, Table2, Users, ListOrdered, Rss } from 'lucide-react'
import { cn } from '@/lib/utils'

export type RoomTab = 'pool' | 'board' | 'teams' | 'hq' | 'feed'

const TABS: Array<{ id: RoomTab; label: string; Icon: typeof LayoutGrid }> = [
  { id: 'pool', label: 'Pool', Icon: LayoutGrid },
  { id: 'board', label: 'Board', Icon: Table2 },
  { id: 'teams', label: 'Teams', Icon: Users },
  { id: 'feed', label: 'Activity', Icon: Rss },
]

/** Bottom tab bar under 768 px. "Queue" opens the pick-queue sheet instead of switching tabs. */
export const MobileTabBar = memo(function MobileTabBar({
  active, onChange, onQueue, queueCount, showQueue, chatUnread = 0,
}: {
  active: RoomTab
  onChange: (tab: RoomTab) => void
  onQueue: () => void
  queueCount: number
  showQueue: boolean
  chatUnread?: number
}) {
  const current = active === 'hq' ? 'teams' : active
  return (
    <nav
      data-mobile-bottom-bar
      className="fixed inset-x-0 bottom-0 z-40 border-t bg-background md:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      aria-label="Draft room views"
    >
      <div className="flex h-full">
        <div className="contents" role="tablist" aria-label="Draft room views">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={current === id}
            onClick={() => onChange(id)}
            className={cn(
              'relative flex-1 min-w-0 min-h-[56px] flex flex-col items-center justify-center gap-0.5 text-xs font-medium',
              current === id ? 'bg-primary/10 text-primary' : 'text-muted-foreground'
            )}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
            {label}
            {id === 'feed' && chatUnread > 0 && (
              <span className="absolute top-1 right-2 rounded-full bg-primary px-1 text-xs text-primary-foreground">
                <span className="sr-only">Unread chat messages </span>{chatUnread > 9 ? '9+' : chatUnread}
              </span>
            )}
          </button>
        ))}
        </div>
        {showQueue && (
          <button
            type="button"
            onClick={onQueue}
            className="relative flex-1 min-w-0 min-h-[52px] flex flex-col items-center justify-center gap-0.5 text-xs font-medium text-muted-foreground"
            aria-label={`Open pick queue (${queueCount})`}
          >
            <ListOrdered className="h-5 w-5" aria-hidden="true" />
            Queue
            {queueCount > 0 && (
              <span className="absolute top-1.5 right-[calc(50%-1.25rem)] min-w-4 h-4 px-1 rounded-full bg-primary text-[10px] font-bold text-primary-foreground flex items-center justify-center">
                {queueCount}
              </span>
            )}
          </button>
        )}
      </div>
    </nav>
  )
})

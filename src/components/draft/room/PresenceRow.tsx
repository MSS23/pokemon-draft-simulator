'use client'

import { memo } from 'react'
import { ScrollStrip } from '@/components/ui/scroll-strip'
import { cn } from '@/lib/utils'
import type { Presence, PresenceEntry } from '@/lib/draft-resync'

const LABEL: Record<Presence, string> = { online: 'online', away: 'away', unknown: 'status unknown' }

/** One line of who is here. The list is `relative` so its sr-only labels scroll with it and never widen the page. */
export const PresenceRow = memo(function PresenceRow({ rows, className }: { rows: PresenceEntry[]; className?: string }) {
  if (rows.length === 0) return null
  const known = rows.some(r => !r.isViewer && r.presence !== 'unknown')
  return (
    <section aria-label="Who is here" className={cn('flex min-w-0 items-center gap-2 text-xs', className)}>
      <span className="shrink-0 font-semibold tabular-nums text-muted-foreground">
        {known || rows.length === 1 ? `${rows.filter(r => r.presence === 'online').length}/${rows.length} online` : 'Checking who is online'}
      </span>
      <ScrollStrip as="ul" activeKey={rows.find(r => r.onClock)?.teamId} className="gap-1.5 py-0.5" tabIndex={0} aria-label="Teams online">
        {rows.map(r => (
          <li
            key={r.teamId}
            data-strip-key={r.teamId}
            data-presence={r.presence}
            className={cn(
              'flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border bg-card px-2 py-1',
              r.onClock && 'border-primary font-semibold',
            )}
          >
            <span
              aria-hidden="true"
              className={cn('h-2 w-2 rounded-full border', r.presence === 'online' ? 'border-green-600 bg-green-600' : 'border-muted-foreground')}
            />
            <span className="max-w-[9rem] truncate">{r.name}</span>
            {r.isViewer && <span className="text-muted-foreground">(you)</span>}
            <span className={r.presence === 'away' ? 'text-muted-foreground' : 'sr-only'}>{LABEL[r.presence]}</span>
            {r.onClock && <span className="text-primary max-md:sr-only">On the clock</span>}
          </li>
        ))}
      </ScrollStrip>
    </section>
  )
})

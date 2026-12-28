'use client'

import { useRef } from 'react'
import { PopoverAnchor } from '@radix-ui/react-popover'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { DRAFT_HOTKEYS } from '@/hooks/useDraftHotkeys'
import { cn } from '@/lib/utils'
import { APP_HEADER_PX } from '@/components/team-hq/ui'

/** The "?" button in the draft header (desktop only) and its shortcut list; the "?" key opens it too. */
export function HotkeyHelp({ open, onOpenChange, className }: { open: boolean; onOpenChange: (open: boolean) => void; className?: string }) {
  const button = useRef<HTMLButtonElement>(null)
  const cameFrom = useRef<HTMLElement | null>(null)
  // "?" also works once the button has scrolled away: the list then hangs from the page header.
  const anchor = useRef({
    getBoundingClientRect: () => {
      const r = button.current?.getBoundingClientRect() ?? new DOMRect()
      return new DOMRect(r.x, Math.max(r.y, APP_HEADER_PX - r.height), r.width, r.height)
    },
  })
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button ref={button} type="button" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)"
          className={cn('hidden h-8 w-8 shrink-0 items-center justify-center rounded-md border text-sm font-semibold text-muted-foreground hover:bg-muted hover:text-foreground md:inline-flex', className)}>
          ?
        </button>
      </PopoverTrigger>
      {/* After the trigger: the last one to mount is the anchor Radix keeps. */}
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent align="end" aria-label="Keyboard shortcuts" className="w-64 p-3"
        onOpenAutoFocus={() => { cameFrom.current = document.activeElement as HTMLElement | null }}
        // Back to where the keys were, without scrolling the pool away.
        onCloseAutoFocus={e => { e.preventDefault(); cameFrom.current?.focus({ preventScroll: true }) }}>
        <h2 className="mb-2 text-sm font-semibold">Keyboard shortcuts</h2>
        <dl className="space-y-1.5 text-sm">
          {DRAFT_HOTKEYS.map(h => (
            <div key={h.label} className="flex items-center justify-between gap-3">
              <dt className="order-2 flex gap-1">
                {h.keys.map(k => <kbd key={k} className="min-w-6 rounded border bg-muted px-1.5 py-0.5 text-center text-xs font-semibold">{k}</kbd>)}
              </dt>
              <dd className="text-muted-foreground">{h.label}</dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  )
}

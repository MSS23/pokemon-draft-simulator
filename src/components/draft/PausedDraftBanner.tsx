'use client'

import { useState } from 'react'
import { Pause, Play, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface Props {
  /** Host or admin: show the Resume action. Others see a read-only notice. */
  canResume: boolean
  onResume: () => Promise<void>
}

/** Banner shown while a draft is paused, so the host can't miss the resume action. */
export function PausedDraftBanner({ canResume, onResume }: Props) {
  const [pending, setPending] = useState(false)

  const handleResume = async () => {
    setPending(true)
    try {
      await onResume()
    } catch {
      // onResume shows its own error toast
    } finally {
      setPending(false)
    }
  }

  return (
    <div
      role="status"
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3"
    >
      <div className="flex items-center gap-2 text-sm">
        <Pause className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
        <span className="font-semibold">
          {canResume ? 'This draft is paused' : 'The host has paused this draft'}
        </span>
        {!canResume && <span className="text-muted-foreground hidden sm:inline">Picks resume when the host restarts it.</span>}
      </div>
      {canResume && (
        <Button size="sm" onClick={handleResume} disabled={pending} className="shrink-0">
          {pending ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Play className="h-3.5 w-3.5 mr-1" />}
          Resume draft
        </Button>
      )}
    </div>
  )
}

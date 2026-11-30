'use client'

import Link from 'next/link'
import { PauseCircle, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { formatPausedFor, type PausableDraft } from '@/lib/paused-drafts'

interface Props {
  drafts: PausableDraft[]
  hiddenCount: number
}

/** Top-of-dashboard card nudging a host to resume drafts they paused. */
export function PausedDraftsNudge({ drafts, hiddenCount }: Props) {
  if (drafts.length === 0) return null

  return (
    <Card role="region" aria-label="Paused drafts" className="border-amber-500/40 bg-amber-500/5">
      <CardContent className="p-4 space-y-3">
        {drafts.map(draft => (
          <div key={draft.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2 min-w-0">
              <PauseCircle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">Your draft {draft.name} is paused</p>
                <p className="text-xs text-muted-foreground">
                  {formatPausedFor(draft.updated_at)}. Players are waiting for you to resume.
                </p>
              </div>
            </div>
            <Button size="sm" className="shrink-0" asChild>
              <Link href={`/draft/${(draft.room_code ?? '').toLowerCase()}`}>
                <Play className="h-3.5 w-3.5 mr-1" />
                Resume draft
              </Link>
            </Button>
          </div>
        ))}
        {hiddenCount > 0 && (
          <p className="text-xs text-muted-foreground">
            and {hiddenCount} more paused draft{hiddenCount === 1 ? '' : 's'}
          </p>
        )}
      </CardContent>
    </Card>
  )
}

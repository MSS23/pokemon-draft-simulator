'use client'

import { useState } from 'react'
import { Trophy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { LeagueService } from '@/lib/league-service'
import { notify } from '@/lib/notifications'
import { friendlyError } from '@/lib/friendly-error'
import { playoffSizes } from '@/lib/playoffs'
import type { Tournament } from '@/lib/tournament-service'
import { cn } from '@/lib/utils'

interface StartPlayoffsModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  leagueId: string
  leagueName: string
  /** Best first: the order the standings show. */
  ranked: { id: string; name: string; record: string }[]
  onSeeded: (tournament: Tournament) => void
}

export function StartPlayoffsModal({ open, onOpenChange, leagueId, leagueName, ranked, onSeeded }: StartPlayoffsModalProps) {
  const sizes = playoffSizes(ranked.length)
  const [chosen, setChosen] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const size = chosen !== null && sizes.includes(chosen) ? chosen : sizes[sizes.length - 1] ?? 0

  const seed = async () => {
    setSaving(true)
    try {
      onSeeded(await LeagueService.seedPlayoffs(leagueId, leagueName, ranked, size))
      onOpenChange(false)
    } catch (err) {
      notify.error('Playoffs not seeded', friendlyError(err, 'Please try again.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Trophy className="h-5 w-5 text-yellow-600 dark:text-yellow-400" aria-hidden />Seed playoffs</DialogTitle>
          <DialogDescription>Single elimination, seeded in standings order. You can swap seeds until you lock the bracket.</DialogDescription>
        </DialogHeader>
        {size === 0 ? <p className="text-sm">Playoffs need at least 2 teams in the standings.</p> : (
          <div className="space-y-4">
            <div role="group" aria-label="Bracket size" className="flex gap-2">
              {sizes.map(n => (
                <button key={n} type="button" aria-pressed={n === size} onClick={() => setChosen(n)}
                  className={cn('min-h-11 flex-1 rounded-lg border text-sm font-semibold', n === size ? 'border-primary bg-primary/10' : 'text-muted-foreground hover:bg-muted')}>
                  Top {n}
                </button>
              ))}
            </div>
            <ol aria-label="Seeds" className="max-h-64 space-y-1 overflow-y-auto">
              {ranked.slice(0, size).map((t, i) => (
                <li key={t.id} className="flex items-center gap-2 rounded bg-muted/50 px-2 py-1.5 text-sm">
                  <span className="w-6 shrink-0 text-center font-semibold tabular-nums">{i + 1}</span>
                  <span className="min-w-0 flex-1 break-words">{t.name}</span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{t.record}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => void seed()} disabled={saving || size === 0}>{saving ? 'Seeding…' : 'Seed bracket'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

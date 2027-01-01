'use client'

/**
 * Create League Modal Component
 *
 * Wizard for creating a league from a completed draft with configuration options:
 * - League name
 * - Number of weeks (6-20)
 * - Match format (best of 1/3/5)
 * - Free agent picks configuration
 */

import { useState, useRef, useEffect, useMemo } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { LeagueService } from '@/lib/league-service'
import { parseScheduleImport, type ImportTeam } from '@/lib/league-schedule-import'
import { supabase } from '@/lib/supabase'
import { createLogger } from '@/lib/logger'
import { friendlyError } from '@/lib/friendly-error'
import { Loader2, Trophy, Users, Calendar, Swords, UserPlus } from 'lucide-react'

const log = createLogger('CreateLeagueModal')

interface CreateLeagueModalProps {
  isOpen: boolean
  onClose: () => void
  draftId: string
  draftName: string
  teamCount: number
  /** Prefill from the draft's leagueWeeks setting, if the host chose one */
  defaultWeeks?: number
  onSuccess: (leagueId: string) => void
}

export function CreateLeagueModal({
  isOpen,
  onClose,
  draftId,
  draftName,
  teamCount,
  defaultWeeks,
  onSuccess,
}: CreateLeagueModalProps) {
  const [leagueName, setLeagueName] = useState(`${draftName} Season 1`)
  const [totalWeeks, setTotalWeeks] = useState(defaultWeeks || 10)
  const [matchFormat, setMatchFormat] = useState<'best_of_1' | 'best_of_3'>('best_of_3')
  const [splitConferences, setSplitConferences] = useState(false)
  const [freeAgentPicksAllowed, setFreeAgentPicksAllowed] = useState(3)
  const [isCreating, setIsCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const createInFlightRef = useRef(false)
  const [useFixedSchedule, setUseFixedSchedule] = useState(false)
  const [scheduleText, setScheduleText] = useState('')
  const [draftTeams, setDraftTeams] = useState<ImportTeam[]>([])

  // Team names and abbreviations to match the pasted schedule against.
  useEffect(() => {
    if (!useFixedSchedule || draftTeams.length > 0 || !supabase) return
    supabase.from('teams').select('id, name, abbreviation').eq('draft_id', draftId)
      .then(({ data }) => setDraftTeams((data ?? []) as ImportTeam[]))
  }, [useFixedSchedule, draftTeams.length, draftId])

  const schedule = useMemo(
    () => (useFixedSchedule && scheduleText.trim() && draftTeams.length > 0 ? parseScheduleImport(scheduleText, draftTeams) : null),
    [useFixedSchedule, scheduleText, draftTeams]
  )
  const scheduleBlocked = useFixedSchedule && (!schedule || schedule.errors.length > 0)

  const canSplitConferences = teamCount >= 4
  const weekOptions = Array.from(
    new Set([6, 8, 10, 12, 14, 16, 18, 20, ...(defaultWeeks ? [defaultWeeks] : [])])
  ).sort((a, b) => a - b)

  const handleCreate = async () => {
    // Ref guard prevents double-submission (state updates are async)
    if (createInFlightRef.current) return
    createInFlightRef.current = true
    setError(null)
    setIsCreating(true)

    try {
      // Create league
      const { leagues } = await LeagueService.createLeagueFromDraft(draftId, {
        leagueName,
        totalWeeks,
        matchFormat,
        splitIntoConferences: !useFixedSchedule && splitConferences && canSplitConferences,
        startDate: new Date(),
        fixedSchedule: useFixedSchedule && schedule ? schedule.fixtures : undefined,
      })

      const leagueId = leagues[0].id

      // Apply extended settings + Pokemon status to EVERY created league
      // (split-conference creation returns two leagues; Conference B used to
      // be skipped and had no team_pokemon_status rows at all)
      for (const league of leagues) {
        await LeagueService.updateLeagueSettings(league.id, {
          matchFormat,
          freeAgentPicksAllowed,
        })
        await LeagueService.initializeLeaguePokemonStatus(league.id)
      }

      onSuccess(leagueId)
      onClose()
    } catch (err) {
      log.error('Failed to create league:', err)
      setError(friendlyError(err, 'Failed to create league'))
    } finally {
      setIsCreating(false)
      createInFlightRef.current = false
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-2xl">
            <Trophy className="h-6 w-6 text-yellow-500" />
            Create League
          </DialogTitle>
          <DialogDescription>
            Configure your post-draft league with weekly fixtures, standings, and optional features
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6 py-4">
          {/* League Name */}
          <div className="space-y-2">
            <Label htmlFor="league-name" className="flex items-center gap-2">
              <Trophy className="h-4 w-4" />
              League Name
            </Label>
            <Input
              id="league-name"
              value={leagueName}
              onChange={(e) => setLeagueName(e.target.value)}
              placeholder="My Pokemon League Season 1"
              aria-required="true"
            />
          </div>

          {/* Total Weeks */}
          <div className="space-y-2">
            <Label htmlFor="total-weeks" className="flex items-center gap-2">
              <Calendar className="h-4 w-4" />
              Number of Weeks
            </Label>
            <Select value={String(totalWeeks)} onValueChange={(v) => setTotalWeeks(Number(v))}>
              <SelectTrigger id="total-weeks">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {weekOptions.map((weeks) => (
                  <SelectItem key={weeks} value={String(weeks)}>
                    {weeks} weeks
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground">
              Each week, teams will play one match in a round-robin format
            </p>
          </div>

          {/* Match Format */}
          <div className="space-y-2">
            <Label htmlFor="match-format" className="flex items-center gap-2">
              <Swords className="h-4 w-4" />
              Match Format
            </Label>
            <Select value={matchFormat} onValueChange={(v) => setMatchFormat(v as 'best_of_1' | 'best_of_3')}>
              <SelectTrigger id="match-format">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="best_of_1">Best of 1 (single game)</SelectItem>
                <SelectItem value="best_of_3">Best of 3 (recommended)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Split Conferences */}
          {canSplitConferences && (
            <div className="flex items-center justify-between p-4 border rounded-lg">
              <div className="space-y-1">
                <Label htmlFor="split-conferences" className="flex items-center gap-2">
                  <Users className="h-4 w-4" />
                  Split into Conferences
                </Label>
                <p className="text-sm text-muted-foreground">
                  Divide teams into Conference A and B for separate standings
                </p>
              </div>
              <Switch
                id="split-conferences"
                checked={splitConferences}
                onCheckedChange={setSplitConferences}
              />
            </div>
          )}

          {/* Fixed schedule */}
          <div className="space-y-3 p-4 border rounded-lg">
            <div className="flex items-center justify-between">
              <div className="space-y-1">
                <Label htmlFor="fixed-schedule" className="flex items-center gap-2">
                  <Calendar className="h-4 w-4" />
                  Use a Fixed Schedule
                </Label>
                <p className="text-sm text-muted-foreground">
                  Paste your own fixtures instead of a random round robin. Sets the number of weeks.
                </p>
              </div>
              <Switch id="fixed-schedule" checked={useFixedSchedule} onCheckedChange={setUseFixedSchedule} />
            </div>
            {useFixedSchedule && (
              <>
                <Textarea
                  aria-label="Fixed schedule"
                  value={scheduleText}
                  onChange={(e) => setScheduleText(e.target.value)}
                  rows={6}
                  className="font-mono text-xs"
                  placeholder={'week,home,away\n1,ATA,BOS\n\nor\n\nWeek 1\nATA v BOS'}
                />
                {schedule && schedule.errors.length > 0 ? (
                  <ul className="list-disc pl-4 text-xs text-destructive" role="alert">
                    {schedule.errors.slice(0, 8).map((e, i) => (
                      <li key={i}>{e.line ? `Line ${e.line}: ` : ''}{e.message}</li>
                    ))}
                  </ul>
                ) : schedule ? (
                  <p className="text-xs text-muted-foreground">
                    {schedule.fixtures.length} fixtures over {schedule.totalWeeks} weeks. Conferences are not split with a fixed schedule.
                  </p>
                ) : null}
              </>
            )}
          </div>

          {/* Free Agent Picks */}
          <div className="space-y-2">
            <Label htmlFor="free-agent-picks" className="flex items-center gap-2">
              <UserPlus className="h-4 w-4" />
              Free Agent Picks Allowed
            </Label>
            <Select value={String(freeAgentPicksAllowed)} onValueChange={(v) => setFreeAgentPicksAllowed(Number(v))}>
              <SelectTrigger id="free-agent-picks">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="0">None</SelectItem>
                <SelectItem value="1">1 pick</SelectItem>
                <SelectItem value="2">2 picks</SelectItem>
                <SelectItem value="3">3 picks</SelectItem>
                <SelectItem value="5">5 picks</SelectItem>
                <SelectItem value="10">10 picks</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-sm text-muted-foreground">
              Teams can claim free agents from the pool after the draft but before the first game is played. Once the first match starts, free agent claims are locked.
            </p>
          </div>

          {error && (
            <div className="p-3 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-800 rounded-md">
              <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={isCreating}>
            Cancel
          </Button>
          <Button onClick={handleCreate} disabled={isCreating || !leagueName.trim() || scheduleBlocked}>
            {isCreating ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Creating League...
              </>
            ) : (
              'Create League'
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

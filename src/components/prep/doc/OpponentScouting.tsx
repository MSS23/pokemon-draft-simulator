'use client'

import { useEffect, useMemo, useState } from 'react'
import { Binoculars } from 'lucide-react'
import { PrepSyncStatus } from '@/components/prep/PrepSyncStatus'
import { usePrepRules } from '@/components/prep/PrepRulesContext'
import type { ScoutingBookState } from '@/components/prep/useScoutingBook'
import { Button } from '@/components/ui/button'
import { EmptyState, HQCard, LoadingLine, MonChip, SectionHeader } from '@/components/team-hq/ui'
import { LeagueService } from '@/lib/league-service'
import { NOTE_LIMITS } from '@/lib/prep/scouting-book'
import { itemNames } from '@/lib/prep/team-builder'
import type { PrepData, PrepMon } from '@/lib/prep/types'
import { aggregateScouting, keyName, scoutGames, scoutWeeks, type ScoutReport, type ScoutWeek } from '@/lib/scouting'
import { ScoutHistory, type HistoryNote } from './ScoutHistory'
import { ScoutRosterRow, SourceMark } from './ScoutRosterRow'

type Loaded = { report: ScoutReport; weeks: ScoutWeek[]; picks: Map<string, { name: string; pokemonId: string }> }

const ITEM_LIST = 'scout-items'
const weekNumbers = (games: ScoutReport['games']) => [...new Set(games.map(g => g.weekNumber))]

/**
 * Opponent scouting for the Matchup doc: what every drafted Pokemon showed in past weeks, a
 * week-by-week history, and my private notes for games without a replay. Built only from
 * completed match reports and those notes, never from their prep, Build sets or team sheets.
 */
export function OpponentScouting({ storeKey, leagueId, opponentTeamId, opponentName, theirs, scouting, data: prep, teamName }: {
  storeKey: string | null
  leagueId: string
  opponentTeamId: string
  opponentName: string
  /** Their drafted roster: every Pokemon gets a row. Only its species is read, never a set. */
  theirs: PrepMon[]
  scouting: ScoutingBookState
  data: PrepData | null
  teamName: (id: string) => string
}) {
  const rules = usePrepRules()
  const [data, setData] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    setData(null)
    setFailed(false)
    LeagueService.getTeamScoutingData(opponentTeamId)
      .then(({ matches, legacy, picks }) => {
        if (!active) return
        const games = scoutGames(matches, opponentTeamId, legacy)
        setData({ report: aggregateScouting(games), weeks: scoutWeeks(matches, opponentTeamId, games), picks })
      })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [opponentTeamId, attempt])

  const items = useMemo(() => itemNames(rules).map(i => <option key={i} value={i} />), [rules])
  const titleId = `scouting-${opponentTeamId}`
  const report = data?.report
  const weeks = data?.weeks ?? []
  const notes = scouting.book.notes
  const roster = new Map(theirs.map(m => [m.pickId, m]))
  const seen = new Map((report?.mons ?? []).map(m => [m.key, m]))
  const others = (report?.mons ?? []).filter(m => !roster.has(m.key))
  const withData = weekNumbers((report?.games ?? []).filter(g => g.mons.length > 0))
  const withBringList = weekNumbers((report?.games ?? []).filter(g => g.source === 'brought'))
  const notedWeeks = theirs.flatMap(m => Object.entries(notes[m.pickId]?.weeks ?? {}))
    .filter(([w, e]) => e.brought && !withBringList.includes(Number(w))).map(([w]) => Number(w))
  const weekChoices = weeks.length
    ? weeks.filter((w, i) => weeks.findIndex(x => x.weekNumber === w.weekNumber) === i)
      .map(w => ({ week: w.weekNumber, label: `Week ${w.weekNumber} vs ${teamName(w.opponentTeamId) || 'another team'}` }))
    : Array.from({ length: NOTE_LIMITS.maxWeek }, (_, i) => ({ week: i + 1, label: `Week ${i + 1}` }))
  const historyNotes: Record<number, HistoryNote[]> = {}
  for (const m of theirs) {
    for (const [week, entry] of Object.entries(notes[m.pickId]?.weeks ?? {})) {
      (historyNotes[Number(week)] ??= []).push({ name: m.name, pokemonId: m.pokemonId, week: entry })
    }
  }
  const monOf = (key: string) => {
    const pick = roster.get(key) ?? data?.picks.get(key)
    return { name: pick?.name ?? keyName(key, new Map()), pokemonId: pick?.pokemonId ?? null }
  }

  return (
    <HQCard aria-labelledby={titleId} className="space-y-3">
      <SectionHeader
        id={titleId}
        icon={Binoculars}
        title={`Scouting: ${opponentName}`}
        hint={report && report.gamesPlayed > 0
          ? `${report.gamesPlayed} game${report.gamesPlayed === 1 ? '' : 's'} over ${weeks.length} completed match${weeks.length === 1 ? '' : 'es'}`
          : 'From completed match reports'}
      />
      {failed ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <p role="alert">Could not load past match reports. Your notes still work.</p>
          <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => setAttempt(n => n + 1)}>Retry</Button>
        </div>
      ) : !report ? (
        <LoadingLine text="Loading past match reports…" />
      ) : report.gamesPlayed === 0 && (
        <EmptyState icon={Binoculars} text={`No completed match reports for ${opponentName} yet.`} hint="Watched them play on Switch or YouTube? Add your own notes below." />
      )}

      {(report || failed) && theirs.length > 0 && (
        <div>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1"><SourceMark source="replay" /><span aria-hidden>Replay</span></span>
            <span className="inline-flex items-center gap-1"><SourceMark source="notes" /><span aria-hidden>Your notes, private to you</span></span>
          </p>
          <PrepSyncStatus sync={scouting.sync} label="Scouting notes" />
          <ul className="divide-y" aria-label={`${opponentName} roster scouting`}>
            {theirs.map(m => (
              <ScoutRosterRow key={m.pickId} mon={m} seen={seen.get(m.pickId)} withData={withData} withBringList={withBringList} notedWeeks={notedWeeks}
                games={report?.gamesPlayed ?? 0} leadGames={report?.leadGames ?? 0} loaded={!!report} scouting={scouting} data={prep} weeks={weekChoices} itemList={ITEM_LIST} />
            ))}
          </ul>
          <datalist id={ITEM_LIST}>{items}</datalist>
        </div>
      )}

      {others.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-xs font-semibold text-muted-foreground">Also seen, not on the current roster</h4>
          <ul className="flex flex-wrap gap-1.5">
            {others.map(m => { const { name, pokemonId } = monOf(m.key); return <li key={m.key}><MonChip id={pokemonId} name={name} tag={`${m.games} game${m.games === 1 ? '' : 's'}`} /></li> })}
          </ul>
        </div>
      )}

      {weeks.length > 0 && (
        <div>
          <h4 className="text-xs font-semibold text-muted-foreground">Week by week</h4>
          <ScoutHistory weeks={weeks} storeKey={storeKey} leagueId={leagueId} teamName={teamName} monOf={monOf} notes={historyNotes} />
        </div>
      )}

      {!!report?.inferredGames && (
        <p className="text-xs text-muted-foreground">Reports without a bring list count only Pokémon seen scoring or fainting.</p>
      )}
      <p className="text-xs text-muted-foreground">Only what was seen in completed matches, and your own notes. {opponentName}&apos;s prep, Build sets and team sheets are never shown.</p>
    </HQCard>
  )
}

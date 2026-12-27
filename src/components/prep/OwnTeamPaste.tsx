'use client'

import { useMemo, useState } from 'react'
import type { ImportResult } from '@/lib/prep/team-builder'
import { showdownName } from '@/lib/prep/team-builder'
import type { PrepRules } from '@/lib/prep/format-rules'
import { parsePokePaste, toPokePaste, type PokemonSet } from '@/lib/pokepaste-parser'
import type { PrepMon } from '@/lib/prep/types'
import { formatPokemonName } from '@/utils/pokemon'
import { usePrepRules } from './PrepRulesContext'
import { usePrepLeagueRules } from './LeagueRulesContext'
import { pasteViolations } from '@/lib/league-rules/legality'

export type TeamImport = (sets: PokemonSet[]) => ImportResult
export type OwnTeam = Record<string, { item: string; moves: string[]; spread?: string }>

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** Which of my Pokemon the paste lists: the Build's chosen team, or the whole drafted roster. */
export type TeamScope = 'build' | 'roster'

/** The Pokemon a scope lists: the chosen Build team in bring order (when one is chosen), else every drafted one. */
export function ownTeamMons(mine: PrepMon[], chosen?: string[], scope: TeamScope = 'build'): PrepMon[] {
  if (scope === 'build' && chosen?.length) return chosen.flatMap(id => mine.filter(m => m.pickId === id))
  return mine
}

/**
 * The player's own team as Showdown text: a set where one exists (Build, then pasted), else the
 * species alone, so a 10-Pokemon roster with 3 sets gives 10 entries. Only `mine` is read, so a
 * closed sheet (CTS) never shows the opponent's sets here.
 */
export function ownTeamText(mine: PrepMon[], rules: Pick<PrepRules, 'statSystem'>, chosen?: string[], scope: TeamScope = 'build'): string {
  return ownTeamMons(mine, chosen, scope).map(mon => !mon.set ? showdownName(mon.name)
    // Build sets hold the format's unit; label Stat Points so they re-import as Stat Points.
    : toPokePaste(mon.fromBuild && rules.statSystem === 'sp' ? { ...mon.set, statSystem: 'sp' } : mon.set)).join('\n\n')
}

/** League-rule flags on a paste (complex bans, Tera Captains). They only warn: the text stays filled. */
export function useTeamFlags(text: string): string[] {
  const league = usePrepLeagueRules()
  return useMemo(() => pasteViolations(parsePokePaste(text), league.rules, league.captainNames), [text, league])
}

export function OwnTeamPaste({ mine, own, chosen, onImport, onTeamImport }: {
  onTeamImport?: TeamImport
  mine: PrepMon[]
  own?: OwnTeam
  chosen?: string[]
  onImport: (team: OwnTeam) => void
}) {
  const rules = usePrepRules()
  // Autofill follows the draft and Build until the player types or pastes; then their text wins.
  const [edited, setEdited] = useState<string | null>(null)
  const text = edited ?? ownTeamText(mine, rules, chosen)
  // League rules flag the team; they never stop the autofill or an import.
  const flags = useTeamFlags(text)
  const [message, report] = useState('')
  const roster = mine.filter(mon => own?.[mon.pickId])
  function apply(raw: string) {
    const sets = parsePokePaste(raw)
    const next: OwnTeam = {}
    if (!sets.length || sets.length > 6) return report('Paste one to six Pokémon in Showdown format.')
    if (onTeamImport) {
      const result = onTeamImport(sets)
      if (result.imported.length && !result.skipped.length) setEdited(null)
      report(result.skipped.length
        ? result.skipped.map(s => s.name + ' — ' + s.reason).join('. ')
        : 'Team ready in Build, Damage and Game Notes.')
      return
    }
    for (const set of sets) {
      const matches = mine.filter(m => normalize(m.name) === normalize(set.name))
      if (matches.length !== 1 || next[matches[0].pickId]) {
        return report('Check the exact form and remove duplicates for ' + set.name.slice(0, 60) + '. Nothing imported.')
      }
      if (set.moves.length > 4 || (set.item?.length ?? 0) > 100 || set.moves.some(m => m.length > 100)) {
        return report('Check your item and up to four moves per Pokémon.')
      }
      next[matches[0].pickId] = { item: set.item ?? '', moves: set.moves }
    }
    onImport(next)
    setEdited('')
    report('Team ready for every game in this set.')
  }
  return <details className="rounded-xl border bg-card px-3">
    <summary className="cursor-pointer py-3 text-sm font-semibold">
      {roster.length ? 'My team · ' + roster.length + (onTeamImport ? ' Pokémon' : ' imported') : 'Paste my team'}
    </summary>
    <div className="space-y-2 pb-3">
      <p className="text-sm text-muted-foreground">{onTeamImport ? 'Filled from your draft and Build, in open and closed sheets. Edit it or paste a new team to update Build, Damage and Game Notes.' : 'Paste your Showdown team once. Items and moves follow your picks in every game. Choose leads and backups separately.'}</p>
      {roster.map(mon => {
        const set = own![mon.pickId]
        return <div key={mon.pickId} className="break-words text-sm">
          <strong>{formatPokemonName(mon.name)}</strong> {set.item}
          <p className="text-muted-foreground">{set.moves.join(' · ')}</p>
          {set.spread && <p className="text-xs text-muted-foreground">{set.spread}</p>}
        </div>
      })}
      <textarea aria-label="My Showdown team" rows={edited === null && text ? 8 : 3} className="w-full rounded-lg border bg-background p-2 text-base"
        placeholder="Sylveon @ Throat Spray" value={text}
        onPaste={event => {
          const raw = event.clipboardData.getData('text/plain')
          if (!onTeamImport && edited === null && !roster.length && raw.trim()) {
            event.preventDefault()
            setEdited(raw)
            apply(raw)
          }
        }}
        onChange={event => { setEdited(event.target.value); report('') }} />
      {edited !== null && !!text.trim() && <button type="button" className="min-h-11 rounded-lg border px-3 text-sm font-semibold"
        onClick={() => apply(text)}>{roster.length ? 'Replace my team' : 'Import my team'}</button>}
      {flags.length > 0 && <div data-league-flags className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-2 text-sm">
        <p className="font-semibold">Check these league rules</p>
        <ul className="list-disc pl-5">{flags.map(flag => <li key={flag}>{flag}</li>)}</ul>
      </div>}
      <p role="status" className="text-sm">{message}</p>
    </div>
  </details>
}

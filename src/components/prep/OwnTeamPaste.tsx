'use client'

import { useState } from 'react'
import type { ImportResult } from '@/lib/prep/team-builder'
import { parsePokePaste, type PokemonSet } from '@/lib/pokepaste-parser'
import type { PrepMon } from '@/lib/prep/types'
import { formatPokemonName } from '@/utils/pokemon'

export type TeamImport = (sets: PokemonSet[]) => ImportResult
export type OwnTeam = Record<string, { item: string; moves: string[]; spread?: string }>

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

export function OwnTeamPaste({ mine, own, onImport, onTeamImport }: {
  onTeamImport?: TeamImport
  mine: PrepMon[]
  own?: OwnTeam
  onImport: (team: OwnTeam) => void
}) {
  const [text, setText] = useState('')
  const [message, report] = useState('')
  const roster = mine.filter(mon => own?.[mon.pickId])
  function apply(raw: string) {
    const sets = parsePokePaste(raw)
    const next: OwnTeam = {}
    if (!sets.length || sets.length > 6) return report('Paste one to six Pokémon in Showdown format.')
    if (onTeamImport) {
      const result = onTeamImport(sets)
      if (result.imported.length && !result.skipped.length) setText('')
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
    setText('')
    report('Team ready for every game in this set.')
  }
  return <details className="rounded-xl border bg-card px-3">
    <summary className="cursor-pointer py-3 text-sm font-semibold">
      {roster.length ? 'My team · ' + roster.length + (onTeamImport ? ' Pokémon' : ' imported') : 'Paste my team'}
    </summary>
    <div className="space-y-2 pb-3">
      <p className="text-sm text-muted-foreground">{onTeamImport ? 'One paste updates Build, Damage and Game Notes. Choose leads and backups for each game.' : 'Paste your Showdown team once. Items and moves follow your picks in every game. Choose leads and backups separately.'}</p>
      {roster.map(mon => {
        const set = own![mon.pickId]
        return <div key={mon.pickId} className="break-words text-sm">
          <strong>{formatPokemonName(mon.name)}</strong> {set.item}
          <p className="text-muted-foreground">{set.moves.join(' · ')}</p>
          {set.spread && <p className="text-xs text-muted-foreground">{set.spread}</p>}
        </div>
      })}
      <textarea aria-label="My Showdown team" rows={3} className="w-full rounded-lg border bg-background p-2 text-base"
        placeholder="Sylveon @ Throat Spray" value={text}
        onPaste={event => {
          const raw = event.clipboardData.getData('text/plain')
          if (!onTeamImport && !text && !roster.length && raw.trim()) {
            event.preventDefault()
            setText(raw)
            apply(raw)
          }
        }}
        onChange={event => { setText(event.target.value); report('') }} />
      {!!text.trim() && <button type="button" className="min-h-11 rounded-lg border px-3 text-sm font-semibold"
        onClick={() => apply(text)}>{roster.length ? 'Replace my team' : 'Import my team'}</button>}
      <p role="status" className="text-sm">{message}</p>
    </div>
  </details>
}

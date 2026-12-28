'use client'

import { useMemo } from 'react'
import { ClipboardCopy } from 'lucide-react'
import { CollapsibleBlock } from '@/components/team-hq/ui'
import { Button } from '@/components/ui/button'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { usePrepData } from '@/hooks/usePrepData'
import type { MockPokemon } from '@/lib/mock-draft/engine'
import { notify } from '@/lib/notifications'
import { showdownPaste } from '@/lib/picks-bans/catalog'
import { formatEVs } from '@/lib/pokepaste-parser'
import { getPrepRules } from '@/lib/prep/format-rules'
import { playablePaste, playableSets } from '@/lib/vgc-preset-sets'

async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text)
    notify.success(done)
  } catch {
    notify.error('Could not copy', 'Your browser blocked clipboard access.')
  }
}

/** My finished six as a full Showdown team, or as species names only. Nothing leaves the browser. */
export function PlayableExport({ team, formatId }: { team: MockPokemon[]; formatId: string }) {
  const rules = getPrepRules(formatId)
  // Movepools (400 KB and up) are only needed for a Pokemon without a preset.
  const needsData = useMemo(() => playableSets(team, null, formatId) === null, [team, formatId])
  const { data, isLoading, error } = usePrepData(needsData, rules.dataSource)
  const sets = useMemo(() => playableSets(team, data, formatId), [team, data, formatId])

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button className="h-11 w-full sm:w-auto" disabled={!sets} onClick={() => sets && copy(playablePaste(sets), 'Playable Showdown team copied')}>
          <ClipboardCopy aria-hidden />Copy playable Showdown team
        </Button>
        <Button variant="outline" className="h-11 w-full sm:w-auto" onClick={() => copy(showdownPaste(team.map(p => p.name)), 'Showdown paste copied')}>Species only</Button>
      </div>
      {!sets && (
        <p role="status" className="text-xs text-muted-foreground">
          {isLoading ? 'Loading moves for your sets…' : error ? 'Moves could not be loaded, so full sets are not available. Species only still works.' : null}
        </p>
      )}
      {sets && (
        <CollapsibleBlock title="Preview sets" headingLevel="h3" className="rounded-lg border px-3"
          summary={`Six starter sets with ${rules.statName}. Edit them in Showdown.`} bodyClassName="pb-3">
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {sets.map((set, i) => (
              <li key={team[i].id} data-preview-set className="min-w-0 rounded-md border bg-muted/40 p-2 text-xs">
                <div className="flex items-center gap-2">
                  <PokemonSprite pokemonId={team[i].id} pokemonName={team[i].name} className="h-10 w-10 shrink-0 object-contain" />
                  <p className="min-w-0 break-words text-sm font-semibold">{set.name}{set.item && <span className="block text-xs font-normal text-muted-foreground">{set.item}</span>}</p>
                </div>
                <p className="mt-1 break-words">{set.ability} · {set.nature}{set.teraType && ` · Tera ${set.teraType}`}</p>
                <p className="break-words text-muted-foreground">{formatEVs(set.evs)} {rules.units}</p>
                <ul className="mt-1 grid grid-cols-2 gap-x-2">{set.moves.map(m => <li key={m} className="break-words">{m}</li>)}</ul>
              </li>
            ))}
          </ul>
        </CollapsibleBlock>
      )}
    </div>
  )
}

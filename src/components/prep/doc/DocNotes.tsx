'use client'

import { PrepSyncStatus } from '@/components/prep/PrepSyncStatus'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { MonLabel } from '@/components/league/prep/shared'
import { CollapsibleBlock, HQCard } from '@/components/team-hq/ui'
import type { PrepMon } from '@/lib/prep/types'
import { formatPokemonName } from '@/utils/pokemon'
import { useMatchupNotes } from './useMatchupNotes'

export function DocNotes({ storeKey, myTeamId, opponentId, theirs }: {
  storeKey: string | null
  myTeamId: string
  opponentId: string
  theirs: PrepMon[]
}) {
  const { notes, sync, update, setMonNote } = useMatchupNotes(storeKey, myTeamId, opponentId)
  return (
    <HQCard className="space-y-4">
      <PrepSyncStatus sync={sync} label="Matchup notes" />
      <label className="block space-y-1 text-sm font-medium">
        <span>Game plan</span>
        <Textarea
          value={notes.plan}
          disabled={sync.status === 'checking'}
          onChange={e => update({ plan: e.target.value })}
          rows={4}
          placeholder="Win condition, what to keep healthy, what to watch for..."
        />
      </label>
      <label className="block space-y-1 text-sm font-medium">
        <span>Leads / bring</span>
        <Textarea
          value={notes.leads}
          disabled={sync.status === 'checking'}
          onChange={e => update({ leads: e.target.value })}
          rows={3}
          placeholder="Bring 4: ... Lead: ..."
        />
      </label>
      {theirs.length > 0 && (
        <CollapsibleBlock
          title="Per Pokémon"
          headingLevel="h4"
          defaultOpenDesktop
          summary={`${theirs.filter(m => notes.mons[m.pickId]).length} of ${theirs.length} noted`}
        >
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-2 lg:grid-cols-2">
            {theirs.map(m => (
              <li key={m.pickId} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
                <MonLabel mon={m} size="w-6 h-6" className="text-sm sm:w-40 sm:shrink-0" />
                <Input
                  aria-label={`Note on ${formatPokemonName(m.name)}`}
                  value={notes.mons[m.pickId] ?? ''}
                  disabled={sync.status === 'checking'}
                  onChange={e => setMonNote(m.pickId, e.target.value)}
                  className="h-11 md:h-9"
                  placeholder="One line: set guess, how to handle it"
                />
              </li>
            ))}
          </ul>
        </CollapsibleBlock>
      )}
    </HQCard>
  )
}

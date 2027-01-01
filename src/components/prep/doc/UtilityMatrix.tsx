'use client'

import { useMemo } from 'react'
import { usePrepRules } from '@/components/prep/PrepRulesContext'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { StatusPill } from '@/components/team-hq/ui'
import { utilityMatrix, type SeenUtility } from '@/lib/prep/utility-matrix'
import type { PrepData, PrepMon } from '@/lib/prep/types'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'

const NOTHING_SEEN: SeenUtility = {}

function Learners({ mons, seen = [] }: { mons: PrepMon[]; seen?: string[] }) {
  if (!mons.length) return <span className="text-muted-foreground">–</span>
  return (
    <ul className="flex flex-wrap gap-1">
      {mons.map(m => (
        <li key={m.pickId} title={formatPokemonName(m.name)} className="flex items-center gap-1 rounded-full border bg-background py-0.5 pl-0.5 pr-2 text-xs">
          <PokemonSprite pokemonId={m.pokemonId} pokemonName={m.name} className="h-6 w-6 object-contain" />
          <span className="whitespace-nowrap">{formatPokemonName(m.name)}</span>
          {seen.includes(m.pickId) && <StatusPill tone="warn" className="px-1.5">Seen</StatusPill>}
        </li>
      ))}
    </ul>
  )
}

/** Side by side: who on each team fills each role. Scrolls sideways on phones with the role column pinned. */
export function UtilityMatrix({ mine, theirs, data, myName, theirName, seen = NOTHING_SEEN }: {
  mine: PrepMon[]
  theirs: PrepMon[]
  data: PrepData | null
  myName: string
  theirName: string
  /** Moves and abilities scouted in past games that I put in prep. */
  seen?: SeenUtility
}) {
  const rules = usePrepRules()
  const rows = useMemo(() => utilityMatrix(mine, theirs, data, rules, seen), [mine, theirs, data, rules, seen])
  return (
    <div className="space-y-2">
    <div tabIndex={0} role="region" aria-label="Utility table" className="overflow-x-auto rounded-lg border" data-utility-matrix={rules.doubles ? 'doubles' : 'singles'}>
      <table className="w-full min-w-[36rem] text-left text-sm">
        <caption className="sr-only">Utility: who on each team can do each job ({rules.doubles ? 'doubles' : 'singles'} order)</caption>
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="sticky left-0 z-10 w-36 bg-muted px-3 py-2 font-medium">Role</th>
            <th scope="col" className="px-3 py-2 font-medium break-words">You · {myName}</th>
            <th scope="col" className="px-3 py-2 font-medium break-words">Them · {theirName}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ role, you, them, seen: seenIds }) => (
            <tr key={role.id} data-utility-row={role.id} className={cn('border-t align-top', !you.length && !them.length && 'text-muted-foreground')}>
              <th scope="row" className="sticky left-0 z-10 w-36 bg-card px-3 py-2 text-xs font-semibold sm:text-sm">{role.label}</th>
              <td className="px-3 py-2"><Learners mons={you} /></td>
              <td className="px-3 py-2"><Learners mons={them} seen={seenIds} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {rows.some(r => r.seen.length > 0) && <p className="text-xs text-muted-foreground"><StatusPill tone="warn" className="px-1.5">Seen</StatusPill> used in a past game you put in prep. The others can learn it.</p>}
    </div>
  )
}

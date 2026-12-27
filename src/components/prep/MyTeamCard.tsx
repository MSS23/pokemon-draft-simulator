'use client'

import { useId, useRef, useState } from 'react'
import { ClipboardCopy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CollapsibleBlock, HQCard } from '@/components/team-hq/ui'
import type { PrepMon } from '@/lib/prep/types'
import { formatPokemonName } from '@/utils/pokemon'
import { ownTeamMons, ownTeamText, useTeamFlags, type TeamScope } from './OwnTeamPaste'
import { usePrepRules } from './PrepRulesContext'

/** Copy text, falling back to selecting it when the clipboard is blocked. Resolves to a status line. */
export async function copyText(text: string, field: HTMLTextAreaElement | null): Promise<string> {
  try {
    if (!navigator.clipboard?.writeText) throw new Error('no clipboard')
    await navigator.clipboard.writeText(text)
    return 'Copied.'
  } catch {
    field?.select()
    return 'Copy did not work here: the text is selected, copy it yourself.'
  }
}

/**
 * "My team (Showdown)": my own drafted team as a paste, always visible on the Matchup doc and Build,
 * in open and closed team sheets. Sets where built, species-only lines otherwise. Only `mine` is read.
 */
export function MyTeamCard({ mine, chosen }: { mine: PrepMon[]; chosen: string[] }) {
  const rules = usePrepRules()
  const id = useId().replace(/:/g, '')
  const field = useRef<HTMLTextAreaElement>(null)
  // A chosen Build team is the default; the full roster is one tap away.
  const [scopeChoice, setScope] = useState<TeamScope>('build')
  const scope: TeamScope = chosen.length ? scopeChoice : 'roster'
  const [edited, setEdited] = useState<string | null>(null)
  const [status, setStatus] = useState('')
  const mons = ownTeamMons(mine, chosen, scope)
  const text = edited ?? ownTeamText(mine, rules, chosen, scope)
  const flags = useTeamFlags(text)
  const needSet = mons.filter(m => !m.set)
  const withSets = mons.length - needSet.length

  if (!mine.length) return null
  const pick = (next: TeamScope) => { setScope(next); setEdited(null); setStatus('') }
  return (
    <HQCard data-my-team-card aria-labelledby={`${id}-h`} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 id={`${id}-h`} className="text-sm font-semibold">My team (Showdown)</h3>
          <p data-my-team-summary className="text-xs text-muted-foreground">
            {mons.length} Pokémon · {withSets} with {withSets === 1 ? 'a set' : 'sets'}{edited !== null ? ' · edited' : ''}
          </p>
        </div>
        <Button type="button" size="sm" className="h-11 md:h-8" onClick={() => copyText(text, field.current).then(setStatus)}>
          <ClipboardCopy className="mr-1 h-4 w-4" aria-hidden />Copy<span className="sr-only"> my team</span>
        </Button>
      </div>
      {chosen.length > 0 && (
        <div role="group" aria-label="Which Pokémon" className="flex flex-wrap gap-2">
          {([['build', `Build team (${chosen.length})`], ['roster', `Full roster (${mine.length})`]] as const).map(([value, label]) => (
            <Button key={value} type="button" size="sm" variant={scope === value ? 'default' : 'outline'} aria-pressed={scope === value}
              className="h-11 md:h-8" onClick={() => pick(value)}>{label}</Button>
          ))}
        </div>
      )}
      {flags.length > 0 && (
        <div data-league-flags className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-2 text-sm">
          <p className="font-semibold">Check these league rules</p>
          <ul className="list-disc pl-5">{flags.map(flag => <li key={flag}>{flag}</li>)}</ul>
        </div>
      )}
      <CollapsibleBlock title="Show paste" summary="Your own team only, in open and closed team sheets." defaultOpenDesktop headingLevel={null} bodyClassName="space-y-2">
        <label htmlFor={`${id}-paste`} className="sr-only">My team (Showdown) paste</label>
        <textarea
          ref={field}
          id={`${id}-paste`}
          name="my-team-paste"
          rows={Math.min(14, Math.max(4, text.split('\n').length))}
          className="w-full min-w-0 rounded-md border border-input bg-background p-2 font-mono text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          value={text}
          onChange={e => { setEdited(e.target.value); setStatus('') }}
        />
        {needSet.length > 0 && (
          <p data-needs-set className="text-xs text-muted-foreground">
            Species only, needs a set in Build: {needSet.map(m => formatPokemonName(m.name)).join(', ')}.
          </p>
        )}
        {edited !== null && (
          <Button type="button" size="sm" variant="outline" className="h-11 md:h-8" onClick={() => { setEdited(null); setStatus('') }}>
            Reset to my Build
          </Button>
        )}
      </CollapsibleBlock>
      <p role="status" className="text-xs text-muted-foreground">{status}</p>
    </HQCard>
  )
}

'use client'

import { NotebookPen } from 'lucide-react'
import type { Pokemon } from '@/types'
import { formatPokemonName } from '@/utils/pokemon'
import { CollapsibleBlock, HQ_SELECT, abilityLabel } from '@/components/team-hq/ui'
import type { RosterNote } from './useRosterNotes'

/** Per-Pokemon note and expected ability (the ability feeds the defence matrix). Private: localStorage only. Closed on phones. */
export function RosterNotes({ roster, notes, onChange }: {
  roster: Pokemon[]
  notes: Record<string, RosterNote>
  onChange: (pokemonId: string, patch: RosterNote) => void
}) {
  const filled = roster.filter(p => notes[p.id]?.text || notes[p.id]?.ability).length
  return (
    <section aria-label="Notes" className="min-w-0">
      <CollapsibleBlock
        headingLevel="h4"
        icon={NotebookPen}
        title="Notes"
        summary={`Saved in this browser only. Nobody else sees them.${filled ? ` ${filled} filled in.` : ''}`}
        defaultOpenDesktop
      >
        <p className="mb-2 text-xs text-muted-foreground">Saved in this browser only. Nobody else sees them.</p>
        {roster.length === 0 ? (
          <p className="text-sm text-muted-foreground">No picks yet.</p>
        ) : (
          <ul className="grid gap-2 md:grid-cols-2">
            {roster.map(p => {
              const name = formatPokemonName(p.name)
              const note = notes[p.id] ?? {}
              return (
                <li key={p.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1">
                  <span className="col-span-2 text-xs font-medium break-words">{name}</span>
                  <input
                    type="text"
                    maxLength={200}
                    value={note.text ?? ''}
                    onChange={e => onChange(p.id, { text: e.target.value })}
                    placeholder="Set, item, plan..."
                    aria-label={`Note for ${name}`}
                    className={`${HQ_SELECT} w-full min-w-0`}
                  />
                  {p.abilities.length > 1 ? (
                    <select
                      value={note.ability ?? ''}
                      onChange={e => onChange(p.id, { ability: e.target.value || undefined })}
                      aria-label={`Expected ability for ${name}`}
                      className={`${HQ_SELECT} max-w-[9rem]`}
                    >
                      <option value="">Any ability</option>
                      {p.abilities.map(a => <option key={a} value={a}>{abilityLabel(a)}</option>)}
                    </select>
                  ) : <span />}
                </li>
              )
            })}
          </ul>
        )}
      </CollapsibleBlock>
    </section>
  )
}

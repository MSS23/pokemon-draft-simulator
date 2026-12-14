'use client'

import { useState } from 'react'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { CollapsibleBlock, Eyebrow, HQCard, MoveChip, ShowMoreButton, TypeChip } from '@/components/team-hq/ui'
import { groupMoves, moveCardSummary, superEffectiveHitters, threats } from '@/lib/prep/matchup-doc'
import type { PrepData, PrepMon, PrepMove } from '@/lib/prep/types'
import { formatPokemonName } from '@/utils/pokemon'
import { HitChips } from './HitChips'

/** Move chips shown per group before "+N more". */
export const CHIP_LIMIT = 4

const moveDetail = (m: PrepMove) =>
  [m.type, m.category, m.basePower ? `${m.basePower} BP` : null, m.accuracy ? `${m.accuracy}%` : null, m.priority > 0 ? `+${m.priority} priority` : null]
    .filter(Boolean).join(' · ')

function MoveGroup({ label, ids, data }: { label: string; ids: string[]; data: PrepData }) {
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  if (!ids.length) return null
  const shown = all ? ids : ids.slice(0, CHIP_LIMIT)
  const openMove = open ? data.moves[open] : undefined
  return (
    <div data-move-group={label} className="space-y-1">
      <Eyebrow as="h5">{label}</Eyebrow>
      <div className="flex flex-wrap gap-1">
        {shown.map(id => {
          const m = data.moves[id]
          // Title for mouse users; a tap toggles the detail line (no hover-only info).
          return (
            <MoveChip
              key={id}
              name={m.name}
              type={m.type}
              title={`${moveDetail(m)}. ${m.shortDesc}`}
              expanded={open === id}
              onClick={() => setOpen(o => (o === id ? null : id))}
              className="min-h-11 md:min-h-7"
            />
          )
        })}
        {ids.length > CHIP_LIMIT && <ShowMoreButton expanded={all} hidden={ids.length - CHIP_LIMIT} onToggle={() => setAll(a => !a)} />}
      </div>
      {openMove && (
        <p role="status" className="rounded-md bg-muted px-2 py-1 text-xs">
          <span className="font-semibold">{openMove.name}</span> · {moveDetail(openMove)}. {openMove.shortDesc}
        </p>
      )}
    </div>
  )
}

/**
 * One opponent Pokemon: its grouped moves, what of yours hits it, and what of yours it threatens.
 * Closed below md with a one-line summary (non-empty groups and the hit counts); open from md.
 */
export function TheirMoveCard({ mon, mine, data }: { mon: PrepMon; mine: PrepMon[]; data: PrepData | null }) {
  const groups = data ? groupMoves(mon, data) : null
  const hitters = superEffectiveHitters(mine, mon, data)
  const threatened = threats(mon, mine, data)
  const name = formatPokemonName(mon.name)
  return (
    <HQCard as="li" data-their-card className="py-1 sm:py-2">
      <CollapsibleBlock
        defaultOpenDesktop
        headingLevel="h4"
        title={
          <span className="flex min-w-0 items-center gap-2">
            <PokemonSprite pokemonId={mon.pokemonId} pokemonName={mon.name} className="h-8 w-8 shrink-0 object-contain" />
            <span className="min-w-0 break-words">{name}</span>
          </span>
        }
        badge={<span className="flex shrink-0 flex-wrap justify-end gap-1">{mon.types.map(t => <TypeChip key={t} type={t} />)}</span>}
        summary={<span data-move-summary>{moveCardSummary(groups, hitters.length, threatened.length)}</span>}
        bodyClassName="space-y-3 pb-2"
      >
        {data && !groups && (
          <p className="text-sm text-amber-700 dark:text-amber-400">No movepool data for {name}, so its moves are unknown. The lines below use its types only.</p>
        )}
        {groups && (
          groups.some(g => g.moves.length)
            ? groups.map(g => <MoveGroup key={g.id} label={g.label} ids={g.moves} data={data!} />)
            : <p className="text-sm text-muted-foreground">No notable moves in its movepool.</p>
        )}
        <div className="space-y-2 border-t pt-2">
          <div data-hitters className="space-y-1">
            <p className="text-xs font-semibold text-green-700 dark:text-green-400">You hit it super-effectively with</p>
            <HitChips hits={hitters} empty="Nothing on your team." />
          </div>
          <div data-threatens className="space-y-1">
            <p className="text-xs font-semibold text-red-700 dark:text-red-400">It threatens</p>
            <HitChips hits={threatened} empty="Nothing on your team super-effectively." />
          </div>
        </div>
      </CollapsibleBlock>
    </HQCard>
  )
}

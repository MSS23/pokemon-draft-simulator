'use client'

import { useState, type ReactNode } from 'react'
import type { Pokemon } from '@/types'
import { cn } from '@/lib/utils'
import type { RoleCard as RoleCardData } from '@/lib/team-analysis'
import { formatPokemonName } from '@/utils/pokemon'
import { CollapsibleBlock, MonChip, StatusPill } from '@/components/team-hq/ui'

/** Moves shown before "Show all N". */
export const ROLE_MOVES_VISIBLE = 6

function MoveList({ moves }: { moves: RoleCardData['moves'] }) {
  const [all, setAll] = useState(false)
  const shown = all ? moves : moves.slice(0, ROLE_MOVES_VISIBLE)
  return (
    <>
      <ul className="space-y-0.5 text-xs">
        {shown.map(m => (
          <li key={m.label} className="break-words">
            <span className="font-semibold">{m.label}</span>
            <span className="text-muted-foreground">: {m.learners.map(formatPokemonName).join(', ')}</span>
          </li>
        ))}
      </ul>
      {moves.length > ROLE_MOVES_VISIBLE && (
        <button type="button" onClick={() => setAll(v => !v)} className="mt-1 min-h-11 md:min-h-8 text-xs font-semibold text-primary">
          {all ? 'Show fewer' : `Show all ${moves.length}`}
        </button>
      )}
    </>
  )
}

/** "Pivoting (switch out after attacking)" -> short title "Pivoting" + muted subtitle, so titles keep whole words. */
export function splitRoleTitle(title: string): { title: string; subtitle: string | null } {
  const m = /^(.*?)\s*\((.+)\)$/.exec(title)
  return m ? { title: m[1], subtitle: m[2] } : { title, subtitle: null }
}

/** Title + subtitle on the left, status pill right; the pill drops to its own line (never shrinks) on a narrow card. */
function RoleHeading({ title, pill }: { title: string; pill: ReactNode }) {
  const t = splitRoleTitle(title)
  return (
    <span className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
      <span className="min-w-0">
        <span data-role-title className="block text-sm font-semibold leading-snug">{t.title}</span>
        {t.subtitle && <span data-role-subtitle className="block text-xs font-normal text-muted-foreground">{t.subtitle}</span>}
      </span>
      {pill}
    </span>
  )
}

function Members({ names, byName }: { names: string[]; byName: Map<string, Pokemon> }) {
  return (
    <span className="flex flex-wrap gap-1">
      {names.map(name => <MonChip key={name} id={byName.get(name)?.id} name={name} />)}
    </span>
  )
}

/**
 * One role as a collapsible row: title, Covered / Missing badge and who fills it.
 * Members are always MonChips (collapsed summary and expanded list). Expanded: the Pokemon chips and a nested "Show moves" list. A missing role always shows its hint line.
 */
export function RoleCard({ card, byName, compact = false, defaultOpenDesktop = false }: {
  card: RoleCardData
  /** Roster by Pokemon.name, for sprites. */
  byName: Map<string, Pokemon>
  /** No hint line on covered roles. */
  compact?: boolean
  /** Open from md (the Core group). */
  defaultOpenDesktop?: boolean
}) {
  const covered = card.learners.length > 0
  const missingText = card.options.length ? `Nobody learns any of: ${card.options.join(', ')}` : `${card.none}. ${card.hint}.`
  return (
    <article
      aria-label={card.title}
      data-role={card.id}
      className={cn('h-full min-w-0 rounded-lg border bg-background px-2.5', !covered && 'border-dashed border-red-300 dark:border-red-800')}
    >
      {covered ? (
        <CollapsibleBlock
          headingLevel="h6"
          title={<RoleHeading title={card.title} pill={<StatusPill tone="good" className="whitespace-nowrap">Covered by {card.learners.length}</StatusPill>} />}
          summary={<span className="mt-1 block"><Members names={card.learners} byName={byName} /></span>}
          defaultOpenDesktop={defaultOpenDesktop}
          bodyClassName="space-y-2 pb-2.5 pt-0"
        >
          {!compact && <p className="text-xs text-muted-foreground">{card.hint}</p>}
          <ul aria-label={`Fills ${card.title}`} className="flex flex-wrap gap-1">
            {card.learners.map(name => (
              <li key={name} className="min-w-0"><MonChip id={byName.get(name)?.id} name={name} /></li>
            ))}
          </ul>
          <CollapsibleBlock headingLevel={null} title={`Show moves (${card.moves.length})`} bodyClassName="pt-0">
            <MoveList moves={card.moves} />
          </CollapsibleBlock>
        </CollapsibleBlock>
      ) : (
        <div className="py-2">
          <h6 className="m-0"><RoleHeading title={card.title} pill={<StatusPill tone="bad" className="whitespace-nowrap">Missing</StatusPill>} /></h6>
          <p className="text-xs text-muted-foreground break-words">{missingText}</p>
        </div>
      )}
    </article>
  )
}

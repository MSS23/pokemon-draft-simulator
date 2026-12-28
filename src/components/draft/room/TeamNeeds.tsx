'use client'

import { useMemo } from 'react'
import { Check, Gauge, Plus, Shield } from 'lucide-react'
import { HQCard, SectionHeader } from '@/components/team-hq/ui'
import { getPrepRules } from '@/lib/prep/format-rules'
import type { PrepData } from '@/lib/prep/types'
import { draftNeeds, SHARED_WEAKNESS, type NeedsMon } from '@/lib/team-analysis'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'

// relative: keeps the sr-only labels inside the scrolling strip, not widening the page
const PILL = 'relative inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold'

/** Shared weaknesses, base Speed and key roles of the viewer's roster, updated after every pick. */
export function TeamNeeds({ roster, prepData, formatId, variant, className }: {
  roster: NeedsMon[]
  /** The format's movepools; null while they load (move roles are left out until then). */
  prepData: PrepData | null
  formatId?: string
  /** 'strip': one scrolling row (phones); 'card': sidebar. */
  variant: 'strip' | 'card'
  className?: string
}) {
  const { doubles } = getPrepRules(formatId)
  const needs = useMemo(() => draftNeeds(roster, prepData, doubles), [roster, prepData, doubles])

  const weak = needs.weaknesses.map(w => (
    <li key={w.type} className={cn(PILL, 'border-red-600/40 bg-red-600/10 text-red-700 dark:text-red-400')}>
      {w.count}× weak to <span className="capitalize">{w.type}</span>
    </li>
  ))
  const speed = needs.fastest && (
    <li className={cn(PILL, 'bg-muted/50')} title="Species base Speed, before level, nature and training">
      <Gauge className="h-3.5 w-3.5" aria-hidden />Fastest: {needs.fastest.speed} base Spe
      <span className="font-normal text-muted-foreground">{formatPokemonName(needs.fastest.name)}</span>
    </li>
  )
  const roles = needs.roles.filter(r => r.have).map(r => {
    const names = r.have!.map(formatPokemonName).join(', ')
    return r.have!.length ? (
      <li key={r.id} title={`Can have it: ${names}`} className={cn(PILL, 'border-green-600/40 bg-green-600/10 text-green-800 dark:text-green-400')}>
        <Check className="h-3.5 w-3.5" aria-hidden /><span className="sr-only">Covered: </span>{r.label}
        {variant === 'card' && r.have!.length > 1 && <span className="font-normal tabular-nums">{r.have!.length}</span>}
      </li>
    ) : (
      <li key={r.id} className={cn(PILL, 'border-dashed text-muted-foreground')}>
        <Plus className="h-3.5 w-3.5" aria-hidden />Need {r.label}
      </li>
    )
  })

  if (variant === 'strip') {
    return (
      <section aria-label="Team needs" data-team-needs="strip" tabIndex={0} className={cn('overflow-x-auto rounded-md [scrollbar-width:none]', className)}>
        <ul className="flex w-max gap-1.5">
          {roster.length === 0 ? <li className={cn(PILL, 'border-dashed text-muted-foreground')}>Team needs show after your first pick</li> : <>{weak}{speed}{roles}</>}
        </ul>
      </section>
    )
  }
  return (
    <HQCard className={cn('space-y-3', className)} aria-label="Team needs" data-team-needs="card">
      <SectionHeader icon={Shield} title="Team needs" hint={doubles ? 'Doubles' : 'Singles'} />
      {roster.length === 0 ? <p className="text-sm text-muted-foreground">Shared weaknesses, Speed and roles show after your first pick.</p> : (
        <>
          <ul className="flex flex-wrap gap-1.5">
            {weak.length ? weak : <li className="text-xs text-muted-foreground">No type hits {SHARED_WEAKNESS} or more of your team.</li>}
            {speed}
          </ul>
          <ul className="flex flex-wrap gap-1.5" aria-label="Key roles">{roles}</ul>
        </>
      )}
    </HQCard>
  )
}

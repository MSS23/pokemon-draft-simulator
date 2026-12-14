'use client'

import { useMemo } from 'react'
import { AlertTriangle, Check, Zap } from 'lucide-react'
import type { Pokemon } from '@/types'
import { cn } from '@/lib/utils'
import { usePrepData } from '@/hooks/usePrepData'
import { evaluatePick } from '@/lib/team-analysis'
import { Eyebrow, HQ_CARD } from '@/components/team-hq/ui'

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const ordinal = (n: number) => {
  const tens = n % 100
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'
  return `${n}${suffix}`
}

type Tone = 'good' | 'bad' | undefined
const ICON = { good: Check, bad: AlertTriangle, neutral: Zap }
const ICON_CLASS = { good: 'text-green-700 dark:text-green-400', bad: 'text-red-700 dark:text-red-400', neutral: 'text-amber-700 dark:text-amber-400' }

/**
 * "If I pick this": weaknesses added and covered, roles filled, points left and speed rank.
 * One line each with an icon (check = good, alert = bad, zap = info); nothing truncated.
 * The role line appears once the movepools have loaded; the rest needs no network and never waits.
 */
export function WhatIfFit({ roster, candidate, budgetLeft, className }: {
  roster: Pokemon[]
  candidate: Pokemon
  /** null for tiered drafts (no points line). */
  budgetLeft: number | null
  className?: string
}) {
  const { data: prep } = usePrepData(true)
  const lines = useMemo(() => {
    const e = evaluatePick(roster, candidate, { budgetLeft, prep })
    const out: Array<{ key: string; label: string; value: string; tone?: Tone }> = []
    if (e.addsWeak.length) out.push({ key: 'weak', label: 'New weakness', value: e.addsWeak.map(cap).join(', '), tone: 'bad' })
    if (e.fixesWeak.length) out.push({ key: 'fixes', label: 'Covers your weakness to', value: e.fixesWeak.map(cap).join(', '), tone: 'good' })
    if (e.newHoles.length) out.push({ key: 'holes', label: 'New hole (3+ weak)', value: e.newHoles.map(cap).join(', '), tone: 'bad' })
    if (!e.addsWeak.length && !e.fixesWeak.length && !e.newHoles.length) out.push({ key: 'types', label: 'Types', value: 'No change to type holes' })
    if (e.rolesGained.length) out.push({ key: 'roles', label: 'Fills role', value: e.rolesGained.join(', '), tone: 'good' })
    else if (e.rolesDeepened.length) {
      const d = e.rolesDeepened[0]
      out.push({ key: 'roles', label: 'Roles', value: `Adds a ${ordinal(d.count)} Pokemon with ${d.title}` })
    }
    if (e.pointsLeftAfter != null) out.push({ key: 'points', label: 'Points left after', value: String(e.pointsLeftAfter), tone: e.pointsLeftAfter < 0 ? 'bad' : undefined })
    out.push({ key: 'speed', label: 'Speed', value: `${ordinal(e.speedRank.rank)} fastest of ${e.speedRank.of} on your team` })
    return out
  }, [roster, candidate, budgetLeft, prep])

  return (
    <section aria-label="How this pick fits" className={cn(HQ_CARD, 'p-3 sm:p-3 text-left text-sm', className)}>
      <Eyebrow as="h4" className="mb-1.5">Team fit</Eyebrow>
      <ul className="space-y-1">
        {lines.map(l => {
          const tone = l.tone ?? 'neutral'
          const Icon = ICON[tone]
          return (
            <li key={l.key} className="flex items-start gap-2 leading-snug">
              <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', ICON_CLASS[tone])} aria-hidden />
              <span data-fit={l.key} className="min-w-0 break-words">
                {l.key !== 'types' && <span className="font-semibold">{l.label}: </span>}
                <span className={cn(l.tone === 'good' && 'text-green-700 dark:text-green-400', l.tone === 'bad' && 'text-red-700 dark:text-red-400')}>{l.value}</span>
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

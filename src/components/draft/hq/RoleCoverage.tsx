'use client'

import { useMemo } from 'react'
import { ListChecks } from 'lucide-react'
import type { Pokemon } from '@/types'
import { usePrepData } from '@/hooks/usePrepData'
import { roleView } from '@/lib/team-analysis'
import { EmptyState, Eyebrow, LoadingLine, SectionHeader, StatusPill } from '@/components/team-hq/ui'
import { RoleCard } from './RoleCard'

/**
 * Role cards stay at least 18rem wide: one column in a narrow container, at most 3 when there is room
 * (a width rule, not a breakpoint, because Team HQ sits in panels of different widths). 1rem = the two gap-2 gaps.
 */
const ROLE_GRID = { gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, max(18rem, calc((100% - 1rem) / 3))), 1fr))' }

/**
 * Who on the roster fills each role (speed control, Fake Out, pivoting...) and which roles nobody covers.
 * Each role is one collapsed row; Core opens from md. Movepools (about 410 KB) load once the roster has a Pokemon.
 */
export function RoleCoverage({ roster, title = 'Roles', compact = false }: {
  roster: Pokemon[]
  title?: string
  /** One column, no hints on covered roles. */
  compact?: boolean
}) {
  const { data, error } = usePrepData(roster.length > 0)
  const view = useMemo(() => (data && roster.length ? roleView(roster, data) : null), [data, roster])
  const byName = useMemo(() => new Map(roster.map(p => [p.name, p])), [roster])

  return (
    <section aria-label={title} className="min-w-0 space-y-3">
      <SectionHeader icon={ListChecks} title={title} hint={view && `${view.covered} of ${view.total} roles covered`} />
      {roster.length === 0 ? (
        <EmptyState text="No picks yet." hint="Roles show once you draft." />
      ) : error ? (
        <p role="status" className="text-sm text-muted-foreground">Move data did not load. The defence matrix and stats still work.</p>
      ) : !view ? (
        <LoadingLine text="Loading movepools..." />
      ) : (
        <>
          {view.missing.length > 0 && (
            <ul data-role-summary aria-label="Missing roles" className="flex flex-wrap gap-1.5">
              {view.missing.map(c => <li key={c.id}><StatusPill tone="bad" className="text-xs font-medium">{c.none}</StatusPill></li>)}
            </ul>
          )}
          {view.groups.map(g => (
            <div key={g.id} className="space-y-1.5">
              <Eyebrow as="h5">{g.title}</Eyebrow>
              <ul data-role-grid className="grid grid-cols-1 items-start gap-2" style={compact ? undefined : ROLE_GRID}>
                {g.cards.map(c => (
                  <li key={c.id} className="min-w-0">
                    <RoleCard card={c} byName={byName} compact={compact} defaultOpenDesktop={g.id === 'core'} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </section>
  )
}

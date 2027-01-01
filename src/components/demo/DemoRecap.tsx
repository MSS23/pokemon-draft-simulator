'use client'

import { useMemo } from 'react'
import { DraftRecap } from '@/components/draft/DraftRecap'
import { useDraftRecapData, type RecapInput } from '@/hooks/useDraftRecapData'
import { DEMO_LEAGUE, DEMO_MY_TEAM, DEMO_SCHEDULE, DEMO_TEAMS, demoHref, demoPrepHref } from '@/lib/demo-league'
import { prepTarget } from '@/lib/league-schedule-view'

const RECAP_TEAMS: RecapInput[] = DEMO_TEAMS.map(t => ({ id: t.id, name: t.name, coach: t.coach, picks: t.picks }))

/** The demo's draft recap, in its own file so that the other sections do not download it. */
export function DemoRecap({ firstOpponent }: { firstOpponent: string }) {
  const data = useDraftRecapData(RECAP_TEAMS, DEMO_LEAGUE.formatId)
  const next = prepTarget(DEMO_SCHEDULE, DEMO_MY_TEAM)
  const { mons } = data
  const undrafted = useMemo(() => {
    const drafted = new Set(DEMO_TEAMS.flatMap(t => t.picks.map(p => p.pokemonId)))
    return mons?.filter(p => !drafted.has(p.id))
  }, [mons])
  return (
    <DraftRecap
      {...data}
      draftName={DEMO_LEAGUE.name}
      formatId={DEMO_LEAGUE.formatId}
      draftType="points"
      budget={DEMO_LEAGUE.budget}
      viewerTeamId={DEMO_MY_TEAM}
      steps={{
        kind: 'room',
        build: `${demoPrepHref(DEMO_MY_TEAM, firstOpponent)}&tab=build`,
        prep: next?.kind === 'match' ? demoPrepHref(DEMO_MY_TEAM, next.opponentId) : demoHref('standings'),
        prepLabel: next?.label ?? 'View final standings',
      }}
      freeAgentsHref={null}
      previewAgents={undrafted}
    />
  )
}

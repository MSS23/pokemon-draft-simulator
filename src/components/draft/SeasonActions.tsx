'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { LeagueService } from '@/lib/league-service'

export function SeasonActions({ draftId, teamId, room, league: known }: {
  draftId: string
  teamId?: string | null
  room: string
  /** The league a parent already resolved (null = none); leave it out to look it up here. */
  league?: { id: string; knockout: boolean } | null
}) {
  const [season, setSeason] = useState<{ id: string; next?: string; opponent?: string; tournament?: boolean }>()
  useEffect(() => {
    let active = true
    setSeason(undefined)
    const lookup = known !== undefined
      ? Promise.resolve(known)
      : LeagueService.getLeagueByDraftId(draftId, teamId).then(l => l && { id: l.id, knockout: l.leagueType === 'knockout' })
    lookup.then(async league => {
      if (!active || !league) return
      const { id, knockout: tournament } = league
      setSeason({ id, tournament })
      if (!teamId || tournament) return
      const schedule = await LeagueService.getFullSchedule(id)
      const match = schedule.flatMap(w => w.matches).find(m =>
        (m.status === 'scheduled' || m.status === 'in_progress') && [m.homeTeamId,m.awayTeamId].includes(teamId))
      if (!active || !match) return
      const opponent = match.homeTeamId === teamId ? match.awayTeam : match.homeTeam
      if (opponent) setSeason({ id, next: 'Week ' + match.weekNumber + ' · vs ' + opponent.name, opponent: opponent.id })
    }).catch(() => { /* Draft prep stays available during a league outage. */ })
    return () => { active = false }
  }, [draftId, teamId, known])
  const base = season && !season.tournament ? '/league/' + season.id : ''
  const query = teamId && season?.opponent ? '?team=' + teamId + '&opponent=' + season.opponent : ''
  return <section className="rounded-xl bg-[#102239] text-white p-5 mb-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
    <div>
      <p className="text-sm text-slate-300">Draft complete</p>
      <h2 className="text-xl font-bold tracking-tight">{season?.next ?? 'Prepare a matchup'}</h2>
      <p className="mt-1 text-sm text-slate-300">Compare moves, abilities and speed. Build your six.</p>
    </div>
    <div className="flex flex-wrap items-center gap-4 text-sm font-semibold">
      <Link className="rounded-lg bg-[#ff8aaa] text-[#24101d] px-4 py-3 max-sm:w-full text-center" href={(base || '/draft/' + room) + '/prep' + query}>Prep matchup →</Link>
      <Link className="py-3" href={(base || '/draft/' + room) + '/prep' + query + (query ? '&' : '?') + 'tab=games'}>Game notes</Link>
      {base && <><Link className="py-3" href={base}>League hub</Link><Link className="py-3" href={base + '/stats'}>Season leaders</Link></>}
      {season?.tournament && <Link href={'/tournament/' + season.id}>Bracket</Link>}
    </div>
  </section>
}

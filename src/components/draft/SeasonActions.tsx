'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useSeasonStart, type SeasonStart } from '@/hooks/useSeasonStart'
import { LeagueService } from '@/lib/league-service'
import { nextHref, prepHref } from '@/lib/post-draft-launchpad'

type League = { id: string; knockout: boolean } | null

export function SeasonActions({ draftId, teamId, room, resolved }: {
  draftId: string
  teamId?: string | null
  room: string
  /** The league and schedule a parent already loaded, so both show the same next match; leave it out to load them here. */
  resolved?: { league: League; season: SeasonStart | null }
}) {
  const [found, setFound] = useState<League>(null)
  const lookUp = !resolved
  useEffect(() => {
    if (!lookUp) return
    let active = true
    setFound(null)
    LeagueService.getLeagueByDraftId(draftId, teamId)
      .then(l => { if (active) setFound(l && { id: l.id, knockout: l.leagueType === 'knockout' }) })
      .catch(() => { /* Draft prep stays available during a league outage. */ })
    return () => { active = false }
  }, [draftId, teamId, lookUp])
  const league = resolved ? resolved.league : found
  const season = league && !league.knockout ? league : null
  const loaded = useSeasonStart(lookUp && season ? season.id : null, teamId ?? null)
  const next = (resolved ? resolved.season : loaded)?.next ?? null
  const to = { room, league, viewer: { teamId: next?.kind === 'match' ? teamId ?? null : null } }
  const games = prepHref(to, next?.kind === 'match' ? { opponent: next.opponentId, week: next.week } : {})
  return <section className="rounded-xl bg-[#102239] text-white p-5 mb-6 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
    <div>
      <p className="text-sm text-slate-300">Draft complete</p>
      <h2 className="text-xl font-bold tracking-tight">{next?.detail ?? 'Prepare a matchup'}</h2>
      <p className="mt-1 text-sm text-slate-300">Compare moves, abilities and speed. Build your six.</p>
    </div>
    <div className="flex flex-wrap items-center gap-4 text-sm font-semibold">
      <Link className="rounded-lg bg-[#ff8aaa] text-[#24101d] px-4 py-3 max-sm:w-full text-center" href={nextHref(to, next)}>{next?.label ?? 'Prep a matchup'} →</Link>
      <Link className="py-3" href={games + (games.includes('?') ? '&' : '?') + 'tab=games'}>Game notes</Link>
      {season && <><Link className="py-3" href={'/league/' + season.id}>League hub</Link><Link className="py-3" href={'/league/' + season.id + '/stats'}>Season leaders</Link></>}
      {league?.knockout && <Link href={'/tournament/' + league.id}>Bracket</Link>}
    </div>
  </section>
}

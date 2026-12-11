'use client'

import { useEffect, useMemo, useState } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { LeagueNav } from '@/components/league/LeagueNav'
import { PokePasteImport } from '@/components/league/PokePasteImport'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { LoadingScreen } from '@/components/ui/loading-states'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PrepMovesTab } from '@/components/league/prep/PrepMovesTab'
import { PrepTypesTab } from '@/components/league/prep/PrepTypesTab'
import { PrepSpeedTab } from '@/components/league/prep/PrepSpeedTab'
import { defaultSide, EMPTY_CALC, PrepCalcTab, type CalcState } from '@/components/league/prep/PrepCalcTab'
import { selectClass } from '@/components/league/prep/shared'
import { useAuth } from '@/contexts/AuthContext'
import { usePokemonIndexById } from '@/hooks/usePokemon'
import { useStoredState } from '@/hooks/useStoredState'
import { LeagueService } from '@/lib/league-service'
import { createLogger } from '@/lib/logger'
import { loadPrepData } from '@/lib/pokemon-api'
import type { PokemonSet } from '@/lib/pokepaste-parser'
import { spreadError } from '@/lib/prep/champions-stats'
import { resolveMoves } from '@/lib/prep/flags'
import { toId } from '@/lib/prep/ids'
import type { PrepMon } from '@/lib/prep/types'
import { supabase } from '@/lib/supabase'
import { UserSessionService } from '@/lib/user-session'
import { formatPokemonName } from '@/utils/pokemon'
import type { League, Team } from '@/types'

const log = createLogger('PrepPage')

type Schedule = Awaited<ReturnType<typeof LeagueService.getFullSchedule>>
type PickRow = { id: string; teamId: string; pokemonId: string; pokemonName: string }
const TABS = ['moves', 'types', 'speed', 'calc'] as const

// Offline: the service worker never caches Supabase rows, so the last league and
// rosters this browser loaded are kept here and used when the network fails.
const readSnapshot = <T,>(key: string): T | null => {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : null } catch { return null }
}
const writeSnapshot = (key: string, value: unknown) => {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* full or blocked storage */ }
}
type LeagueSnapshot = { league: League & { teams: Team[] }; schedule: Schedule; userId: string | null }

/** The pasted set for a rostered Pokemon: same name, else one name starting with the other (Tatsugiri / tatsugiri-curly). */
function matchSet(name: string, sets: PokemonSet[]): PokemonSet | undefined {
  const id = toId(name)
  return sets.find(s => toId(s.name) === id) ?? sets.find(s => id.startsWith(toId(s.name)) || toId(s.name).startsWith(id))
}

/** The first unfinished match of this team, in week order: its opponent. */
function nextOpponent(schedule: Schedule, teamId: string): string | undefined {
  for (const week of schedule) {
    for (const m of week.matches) {
      if (m.status === 'completed') continue
      if (m.homeTeamId === teamId) return m.awayTeamId
      if (m.awayTeamId === teamId) return m.homeTeamId
    }
  }
  return undefined
}

export default function PrepPage() {
  const params = useParams()
  const router = useRouter()
  const searchParams = useSearchParams()
  const leagueId = params.id as string
  const { user } = useAuth()

  const [league, setLeague] = useState<(League & { teams: Team[] }) | null>(null)
  const [schedule, setSchedule] = useState<Schedule>([])
  const [userId, setUserId] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [picks, setPicks] = useState<PickRow[]>([])
  const [notFound, setNotFound] = useState(false)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        let uid = user?.id
        if (!uid) {
          try { uid = (await UserSessionService.getOrCreateSession()).userId } catch { /* guest without a session */ }
        }
        const [leagueData, scheduleData] = await Promise.all([
          LeagueService.getLeague(leagueId),
          LeagueService.getFullSchedule(leagueId),
        ])
        if (cancelled) return
        // getLeague answers null when offline too: only a real miss leaves the page.
        if (!leagueData && navigator.onLine) { setNotFound(true); return }
        if (!leagueData) throw new Error('Offline')
        setUserId(uid ?? null)
        setLeague(leagueData)
        setSchedule(scheduleData)
        writeSnapshot(`prep:${leagueId}:snapshot`, { league: leagueData, schedule: scheduleData, userId: uid ?? null })
      } catch (err) {
        const snap = readSnapshot<LeagueSnapshot>(`prep:${leagueId}:snapshot`)
        if (snap && !cancelled) {
          log.warn('League unavailable; using the copy saved on the last visit', err)
          setLeague(snap.league)
          setSchedule(snap.schedule)
          // Offline, Clerk cannot say who is signed in: reuse the last user so their saved sets load.
          setUserId(snap.userId)
        } else {
          log.error('Failed to load league for prep:', err)
        }
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    void load()
    return () => { cancelled = true }
  }, [leagueId, router, user?.id])

  const myTeam = league?.teams.find(t => !!userId && t.ownerId === userId)
  const store = league ? `prep:${leagueId}:${userId ?? 'guest'}` : null

  // Team: the URL, then your own team, then the first team. Opponent: the URL, then your next match, then any other team.
  const [teamChoice, setTeamChoice] = useStoredState<string>(store && `${store}:team`, '')
  const [opponentChoice, setOpponentChoice] = useStoredState<string>(store && `${store}:opponent`, '')
  const teams = league?.teams ?? []
  const validTeam = (id?: string | null) => (id && teams.some(t => t.id === id) ? id : undefined)
  const teamId = validTeam(searchParams.get('team')) ?? validTeam(teamChoice) ?? myTeam?.id ?? teams[0]?.id
  const opponentId = validTeam(searchParams.get('opponent'))
    ?? validTeam(opponentChoice !== teamId ? opponentChoice : undefined)
    ?? (teamId ? nextOpponent(schedule, teamId) : undefined)
    ?? teams.find(t => t.id !== teamId)?.id

  const choose = (which: 'team' | 'opponent', id: string) => {
    if (which === 'team') setTeamChoice(id)
    else setOpponentChoice(id)
    // A choice replaces the link's preselection.
    if (searchParams.get('team') || searchParams.get('opponent')) router.replace(`/league/${leagueId}/prep`)
  }

  useEffect(() => {
    if (!teamId || !opponentId || !supabase) return
    let cancelled = false
    supabase
      .from('picks')
      .select('id, team_id, pokemon_id, pokemon_name, pick_order')
      .in('team_id', [teamId, opponentId])
      .order('pick_order', { ascending: true })
      .then(({ data, error }) => {
        if (cancelled) return
        const key = `prep:${leagueId}:picks:${teamId}:${opponentId}`
        if (error || !data) {
          log.error('Failed to load rosters for prep:', error)
          setPicks(readSnapshot<PickRow[]>(key) ?? [])
          return
        }
        const rows = data.map(p => ({ id: p.id, teamId: p.team_id, pokemonId: p.pokemon_id, pokemonName: p.pokemon_name }))
        setPicks(rows)
        writeSnapshot(key, rows)
      })
    return () => { cancelled = true }
  }, [leagueId, teamId, opponentId])

  const { data: pokemonById } = usePokemonIndexById()
  const { data: prep, error: prepError } = useQuery({ queryKey: ['prep-data'], queryFn: loadPrepData, staleTime: Infinity, gcTime: Infinity })
  const [sets, setSets] = useStoredState<PokemonSet[]>(store && teamId ? `${store}:sets:${teamId}` : null, [])
  const [tab, setTab] = useStoredState<string>(store && `${store}:tab`, 'moves')
  const [calc, setCalc] = useStoredState<CalcState>(store && teamId && opponentId ? `${store}:calc:${teamId}:${opponentId}` : null, EMPTY_CALC)

  const toMon = (p: PickRow, withSets: PokemonSet[]): PrepMon => {
    const entry = pokemonById?.get(p.pokemonId)
    const name = (entry?.name ?? p.pokemonName).toLowerCase()
    const st = entry?.stats
    return {
      pickId: p.id,
      pokemonId: p.pokemonId,
      name,
      types: entry?.types.map(t => t.name) ?? [],
      stats: st ? { hp: st.hp, atk: st.attack, def: st.defense, spa: st.specialAttack, spd: st.specialDefense, spe: st.speed } : null,
      abilities: entry?.abilities ?? [],
      set: matchSet(name, withSets),
    }
  }
  const mine = useMemo(() => picks.filter(p => p.teamId === teamId).map(p => toMon(p, sets)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [picks, teamId, sets, pokemonById])
  const theirs = useMemo(() => picks.filter(p => p.teamId === opponentId).map(p => toMon(p, [])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [picks, opponentId, pokemonById])

  // Never drop a roster entry silently: list what could not be matched or resolved.
  const warnings = useMemo(() => {
    const out: string[] = []
    if (!pokemonById || !prep) return out
    for (const m of [...mine, ...theirs]) {
      if (!m.stats) out.push(`${m.name}: not in the Pokémon catalogue, so no stats or types.`)
      else if (!prep.learnsets[m.name]) out.push(`${formatPokemonName(m.name)}: no movepool data.`)
    }
    const used = new Set(mine.map(m => m.set))
    for (const s of sets) {
      if (!used.has(s)) out.push(`Pasted ${s.name} matches no Pokémon on this team.`)
      const { unresolved } = resolveMoves(s.moves, prep)
      if (unresolved.length) out.push(`${s.name}: unknown moves ${unresolved.join(', ')}.`)
      const err = spreadError(s.evs)
      if (err) out.push(`${s.name}: ${err} (the EVs: line is read as Stat Points).`)
    }
    return out
  }, [mine, theirs, sets, prep, pokemonById])

  if (isLoading) return <LoadingScreen title="Loading Matchup Prep..." description="Fetching rosters and movepools." />
  if (!league) {
    return (
      <div className="container mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <h1 className="text-xl font-bold">{notFound ? 'League not found' : 'Failed to load league'}</h1>
        <p className="text-sm text-muted-foreground">
          {notFound ? 'It may have been deleted, or you may need to sign in to see it.' : 'Check your connection and try again.'}
        </p>
        <Button onClick={() => router.push('/')}>Go home</Button>
      </div>
    )
  }

  const sendToCalc = (pickId: string, moveId: string) => {
    const mon = theirs.find(m => m.pickId === pickId)
    if (!mon) return
    setCalc(s => ({
      ...s,
      attacker: defaultSide(mon, 'attacker'),
      moveId,
      spread: undefined,
      defender: s.defender && theirs.some(m => m.pickId === s.defender!.pickId) ? undefined : s.defender,
    }))
    setTab('calc')
  }

  const teamName = (id?: string) => teams.find(t => t.id === id)?.name ?? ''
  const ready = !!prep && !!pokemonById && mine.length > 0 && theirs.length > 0

  return (
    <div className="min-h-screen bg-background">
      <LeagueNav
        leagueName={league.name}
        currentWeek={league.currentWeek || 1}
        totalWeeks={league.totalWeeks}
        teamCount={league.teams.length}
        isMember={!!myTeam}
      />
      <div className="container mx-auto px-4 py-4 max-w-6xl space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">Your team
            <select className={selectClass} value={teamId ?? ''} onChange={e => choose('team', e.target.value)}>
              {teams.map(t => <option key={t.id} value={t.id}>{t.name}{t.id === myTeam?.id ? ' (you)' : ''}</option>)}
            </select>
          </label>
          <span className="pb-2 text-sm font-semibold text-muted-foreground">vs</span>
          <label className="flex flex-col gap-1 text-xs font-medium text-muted-foreground">Opponent
            <select className={selectClass} value={opponentId ?? ''} onChange={e => choose('opponent', e.target.value)}>
              {teams.filter(t => t.id !== teamId).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        </div>

        <Card>
          <CardContent className="pt-4 space-y-2">
            <PokePasteImport onImport={setSets} existingPokemonNames={mine.map(m => m.name)} />
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {sets.length
                ? <>
                    <span>{sets.length} pasted sets for {teamName(teamId)}, saved in this browser only.</span>
                    <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setSets([])}>Clear sets</Button>
                  </>
                : <span>Paste your team&apos;s sets so speed tiers and the calc use your real spreads. They stay in this browser.</span>}
            </div>
          </CardContent>
        </Card>

        {warnings.length > 0 && (
          <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/40 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
            <p className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" /> Check these</p>
            <ul className="mt-1 list-disc pl-6">{warnings.map(w => <li key={w}>{w}</li>)}</ul>
          </div>
        )}

        {prepError && <p className="text-sm text-red-600">Movepool data could not load: {prepError.message}</p>}
        {!prepError && !ready && (
          <p className="text-sm text-muted-foreground">
            {teams.length < 2 ? 'This league needs two teams to prep a matchup.' : !prep || !pokemonById ? 'Loading movepools…' : 'Both teams need drafted Pokémon.'}
          </p>
        )}

        {ready && (
          <Tabs value={TABS.includes(tab as typeof TABS[number]) ? tab : 'moves'} onValueChange={setTab}>
            <div className="overflow-x-auto -mx-4 px-4 sm:mx-0 sm:px-0">
              <TabsList className="w-max">
                <TabsTrigger value="moves">Pokémon &amp; moves</TabsTrigger>
                <TabsTrigger value="types">Type weaknesses</TabsTrigger>
                <TabsTrigger value="speed">Speed tiers</TabsTrigger>
                <TabsTrigger value="calc">Damage calc</TabsTrigger>
              </TabsList>
            </div>
            <TabsContent value="moves" className="mt-4">
              <PrepMovesTab mons={theirs} data={prep} onSendToCalc={sendToCalc} />
            </TabsContent>
            <TabsContent value="types" className="mt-4">
              <PrepTypesTab mine={mine} theirs={theirs} />
            </TabsContent>
            <TabsContent value="speed" className="mt-4">
              <PrepSpeedTab mine={mine} theirs={theirs} storageKey={store} />
            </TabsContent>
            <TabsContent value="calc" className="mt-4">
              <PrepCalcTab mine={mine} theirs={theirs} data={prep} state={calc} setState={setCalc} />
            </TabsContent>
          </Tabs>
        )}
      </div>
    </div>
  )
}

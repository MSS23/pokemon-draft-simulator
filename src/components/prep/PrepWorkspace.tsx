'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import { useRouter, useSearchParams } from 'next/navigation'
import { AlertTriangle, ChevronDown, ClipboardPaste, Users } from 'lucide-react'
import { PokePasteImport } from '@/components/league/PokePasteImport'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CollapsibleBlock, EmptyState, HQCard, HQ_SELECT, LoadingLine } from '@/components/team-hq/ui'
import { PrepTypesTab } from '@/components/league/prep/PrepTypesTab'
import { PrepSpeedTab } from '@/components/league/prep/PrepSpeedTab'
import { MatchupDoc } from '@/components/prep/doc/MatchupDoc'
import { VsBanner } from '@/components/league/VsBanner'
import { MyTeamCard } from '@/components/prep/MyTeamCard'
import { PrepRulesProvider } from '@/components/prep/PrepRulesContext'
import { LeagueRulesProvider } from '@/components/prep/LeagueRulesContext'
import { useLeagueRules } from '@/hooks/useLeagueRules'
import { usePokemonIndexById } from '@/hooks/usePokemon'
import { usePrepData } from '@/hooks/usePrepData'
import { usePrepState } from './usePrepState'
import { useThreatBook } from './useThreatBook'
import { WorkspaceSyncStatus } from './PrepSyncStatus'
import { createLogger } from '@/lib/logger'
import type { PokemonSet } from '@/lib/pokepaste-parser'
import { calcAfterImport, defaultSide, readCalc, type CalcState } from '@/lib/prep/calc-state'
import { resolveMoves } from '@/lib/prep/flags'
import { getPrepRules } from '@/lib/prep/format-rules'
import { spreadError } from '@/lib/prep/stats'
import { importTeamSets, matchMon, type ImportResult, buildToPokemonSet, pastedInvestment, readBuild, reconcileBuild, usableSet, type BuildState } from '@/lib/prep/team-builder'
import { pinsFor } from '@/lib/prep/threat-matrix'
import { EMPTY_TRAINER, readTrainer, trainerKey, type TrainerInfo } from '@/lib/prep/trainer-info'
import type { PrepMon } from '@/lib/prep/types'
import { bestOf as bestOfFormat } from '@/lib/playoffs'
import { formatPokemonName } from '@/utils/pokemon'
import { getTeamColor } from '@/utils/team-colors'

const log = createLogger('PrepWorkspace')

const TabLoading = () => <LoadingLine text="Loading…" />
/** Shown in place of a tab whose code did not arrive, so a lost connection never takes the whole page down. */
const TabFailed = () => (
  <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
    <p>This tab could not load. Check your connection, then reload the page.</p>
    <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => window.location.reload()}>Reload</Button>
  </div>
)
const failed = (err: unknown) => { log.error('A prep tab could not load:', err); return TabFailed }
// The Matchup doc is what a visit starts on. These load when their tab opens; the calc brings @smogon/calc with it.
const PrepBuildTab = dynamic(() => import('@/components/prep/build/PrepBuildTab').then(m => m.PrepBuildTab, failed), { loading: TabLoading })
const PrepMovesTab = dynamic(() => import('@/components/league/prep/PrepMovesTab').then(m => m.PrepMovesTab, failed), { loading: TabLoading })
const PrepCalcTab = dynamic(() => import('@/components/league/prep/PrepCalcTab').then(m => m.PrepCalcTab, failed), { loading: TabLoading })
const CalcHandoff = dynamic(() => import('@/components/prep/CalcHandoff').then(m => m.CalcHandoff))
const TurnPractice = dynamic(() => import('./TurnPractice').then(m => m.TurnPractice, failed), { loading: TabLoading })
const GameNotebook = dynamic(() => import('./GameNotebook').then(m => m.GameNotebook, failed), { loading: TabLoading })

/** Notes under this key that may not have reached the account yet: their tab must mount, because mounting sends them. */
function hasUnsent(prefix: string): boolean {
  try {
    return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) ?? '')
      .some(k => k.startsWith(prefix) && !localStorage.getItem(k)?.includes('"dirty":false'))
  } catch { return false }
}

export interface PrepTeam { id: string; name: string }
export interface PrepPick { id: string; teamId: string; pokemonId: string; pokemonName: string; /** Price paid, shown on the Matchup doc. */ cost?: number }

/** 'doc' (the Matchup doc) first and default; 'build' is the team builder; the rest are the deep dives. */
const TABS = ['doc', 'build', 'moves', 'types', 'speed', 'calc', 'games', 'practice'] as const
type Tab = typeof TABS[number]
const isTab = (t: string | null): t is Tab => !!t && (TABS as readonly string[]).includes(t)
const primary = (v: Tab) => v === 'doc' || v === 'build' || v === 'calc'
const PHONE_LABELS: Record<Tab, string> = {
  doc: 'Matchup', games: 'Game notes', practice: 'Practice', build: 'Build', moves: 'Moves', types: 'Types', speed: 'Speed', calc: 'Damage',
}
const TAB_LABELS: [Tab, string][] = [
  ['doc', 'Matchup doc'], ['build', 'Build'], ['calc', 'Damage calc'], ['moves', 'Pokémon & moves'], ['types', 'Type weaknesses'], ['speed', 'Speed tiers'], ['games', 'Game notes'], ['practice', 'Practice'],
]

export interface PrepWorkspaceProps {
  /** The league's or draft's format: decides movepools, stats, level, Tera and Megas (getPrepRules). Missing = the default format. */
  formatId?: string | null
  fixtures?: Array<{ id: string; week: number; home: string; away: string; format: string; status: string }>
  bestOf?: 1 | 3
  teams: PrepTeam[]
  /** The viewer's own team, marked "(you)" and chosen by default. */
  myTeamId?: string
  /** localStorage prefix for sets, choices and calc state, e.g. prep:<leagueId>:<userId>; null keeps them in memory. */
  storeKey: string | null
  /** Opponent when neither the URL nor a saved choice names one (a league's next match). Falls back to any other team. */
  defaultOpponent?: (teamId: string) => string | undefined
  /** Rosters of the two chosen teams, in pick order. Keep it stable (useCallback): a new function reloads them. */
  loadPicks: (teamId: string, opponentId: string) => Promise<PrepPick[]>
  /** The page's own URL, used to drop ?team= / ?opponent= once the viewer picks other teams. */
  basePath: string
  /** Shown when there are fewer than two teams. */
  needTeamsText: string
  /** Draft whose settings hold the league power-rules (complex bans, Tera Captains); they flag sets, never block them. */
  leagueDraftId?: string | null
  /** League id: adds the opponent's Scouting section to the Matchup doc. Draft prep has none. */
  leagueId?: string
}

/** Matchup Prep body: team pickers, pasted sets, and the tabs. Used by league and draft prep pages. */
export function PrepWorkspace({ fixtures = [], bestOf = 3, formatId, teams, myTeamId, storeKey: store, defaultOpponent, loadPicks, basePath, needTeamsText, leagueDraftId, leagueId }: PrepWorkspaceProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const rules = useMemo(() => getPrepRules(formatId), [formatId])
  const [picks, setPicks] = useState<PrepPick[]>([])

  // Team: the URL, then the saved choice, then your own team, then the first team.
  // Opponent: the URL, then the saved choice, then the default (next match), then any other team.
  const [teamChoice, setTeamChoice, syncTeamChoice] = usePrepState<string>(store && `${store}:team`, '')
  const [opponentChoice, setOpponentChoice, syncOpponentChoice] = usePrepState<string>(store && `${store}:opponent`, '')
  const validTeam = (id?: string | null) => (id && teams.some(t => t.id === id) ? id : undefined)
  const teamId = validTeam(searchParams.get('team')) ?? validTeam(teamChoice) ?? validTeam(myTeamId) ?? teams[0]?.id
  const linkedOpponent = validTeam(searchParams.get('opponent'))
  const opponentId = (linkedOpponent !== teamId ? linkedOpponent : undefined)
    ?? validTeam(opponentChoice !== teamId ? opponentChoice : undefined)
    ?? (teamId ? validTeam(defaultOpponent?.(teamId)) : undefined)
    ?? teams.find(t => t.id !== teamId)?.id

  const choose = (which: 'team' | 'opponent', id: string) => {
    if (which === 'team') setTeamChoice(id)
    else setOpponentChoice(id)
    // A choice replaces the link's preselection.
    if (searchParams.get('team') || searchParams.get('opponent')) router.replace(basePath)
  }

  useEffect(() => {
    if (!teamId || !opponentId) return
    let cancelled = false
    loadPicks(teamId, opponentId)
      .then(rows => { if (!cancelled) setPicks(rows) })
      .catch(err => {
        log.error('Failed to load rosters for prep:', err)
        if (!cancelled) setPicks([])
      })
    return () => { cancelled = true }
  }, [loadPicks, teamId, opponentId])

  const { data: pokemonById } = usePokemonIndexById()
  const { data: prep, error: prepError } = usePrepData(true, rules.dataSource)
  const [rawSets, setSets, syncSets] = usePrepState<PokemonSet[]>(store && teamId ? `${store}:sets:${teamId}` : null, [])
  // Preserve the pasted units in storage. The calc and speed tabs consume format-native values only.
  const { sets, spreadNotes } = useMemo(() => {
    const spreadNotes: string[] = []
    const sets = rawSets.map(set => {
      const { invest, note, error } = pastedInvestment(set, rules)
      const problem = error ?? spreadError(rules, invest)
      if (problem) spreadNotes.push(`${set.name}: ${problem}. Spread ignored.`)
      else if (note) spreadNotes.push(`${set.name}: ${note}.`)
      return { ...set, statSystem: undefined, evs: problem ? {} : invest as Record<string, number> }
    })
    return { sets, spreadNotes }
  }, [rawSets, rules])
  // ?tab= opens a deep dive; otherwise the Matchup doc. Not stored, so the doc is what a visit starts on.
  const [tab, setTab] = useState<Tab>(() => { const t = searchParams.get('tab'); return isTab(t) ? t : 'doc' })
  // Game notes and Practice stay mounted once opened, so unsaved text survives a tab change.
  const [opened, setOpened] = useState<Tab[]>([tab])
  if (!opened.includes(tab)) setOpened([...opened, tab])
  const matchupKeys = { games: `${store}:games:${teamId}:${opponentId}`, practice: `${store}:practice:${teamId}:${opponentId}` }
  const unsentGames = useMemo(() => hasUnsent(matchupKeys.games), [matchupKeys.games])
  const unsentPractice = useMemo(() => hasUnsent(matchupKeys.practice), [matchupKeys.practice])
  // Calc and Build state are read through readCalc / readBuild: corrupt storage falls back to empty,
  // and a spread saved under another stat system is converted.
  const [rawCalc, setRawCalc, syncCalc] = usePrepState<unknown>(store && teamId && opponentId ? `${store}:calc:${teamId}:${opponentId}` : null, null)
  const calc = useMemo(() => readCalc(rawCalc, rules), [rawCalc, rules])
  const setCalc = (next: CalcState | ((prev: CalcState) => CalcState)) =>
    setRawCalc((prev: unknown) => (typeof next === 'function' ? next(readCalc(prev, rules)) : next))

  // Build tab state, per my team + opponent.
  const [rawBuild, setRawBuild, syncBuild] = usePrepState<unknown>(store && teamId && opponentId ? `${store}:build:${teamId}:${opponentId}` : null, null)

  // Ratings, notes and pinned calcs of this matchup; my details for team sheets, one record per account.
  const threats = useThreatBook(store, teamId, opponentId)
  const [rawTrainer, setTrainer, syncTrainer] = usePrepState<TrainerInfo>(trainerKey(store), EMPTY_TRAINER)
  const trainer = useMemo(() => readTrainer(rawTrainer), [rawTrainer])

  const toMon = (p: PrepPick): PrepMon => {
    const entry = pokemonById?.get(p.pokemonId)
    const name = (entry?.name ?? p.pokemonName).toLowerCase()
    const st = entry?.stats
    const older = prep?.species?.[name]
    return {
      pickId: p.id,
      pokemonId: p.pokemonId,
      name,
      types: entry?.types.map(t => t.name) ?? [],
      stats: older?.stats ? older.stats : st ? { hp: st.hp, atk: st.attack, def: st.defense, spa: st.specialAttack, spd: st.specialDefense, spe: st.speed } : null,
      abilities: older?.abilities ?? entry?.abilities ?? [],
    }
  }
  // My roster as drafted (pasted sets only): the Build tab edits from this.
  const roster = useMemo(() => {
    const mons = picks.filter(p => p.teamId === teamId).map(toMon)
    for (const set of sets) {
      const mon = matchMon(set.name, mons)
      if (mon && !mon.set) mon.set = set
    }
    return mons
  },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [picks, teamId, sets, pokemonById, prep])
  // Stale pick ids (traded, dropped) are filtered out here; the cleaned state is written only on the next edit (no write loop).
  const rosterIds = useMemo(() => roster.map(m => m.pickId), [roster])
  // Older team pastes and new matchups can seed Build until this matchup has its own edits.
  const buildFrom = useCallback((raw: unknown) => {
    const saved = reconcileBuild(readBuild(raw, rules), rosterIds)
    return raw == null && rawSets.length ? importTeamSets(rawSets, roster, saved, rules).state : saved
  }, [roster, rosterIds, rules, rawSets])
  const build = useMemo(() => buildFrom(rawBuild), [buildFrom, rawBuild])
  const setBuild = (fn: (prev: BuildState) => BuildState) =>
    setRawBuild((prev: unknown) => fn(buildFrom(prev)))
  function updateBuildItem(id: string, item: string) {
    setBuild(prev => {
      const set = prev.sets[id]
      if (!set || !prev.chosen.includes(id)) return prev
      return { ...prev, sets: { ...prev.sets, [id]: { ...set, item } } }
    })
  }
  const [receipt, setReceipt] = useState<{ key: string; message: string }>()
  const matchup = JSON.stringify([store, teamId, opponentId])
  function importTeam(team: PokemonSet[]): ImportResult {
    const result = importTeamSets(team, roster, build, rules)
    if (result.imported.length) {
      const ids = result.imported.map(mon => mon.pickId)
      // Keep original spread units for future format changes. Ignore unmatched and duplicate entries.
      setSets(result.matched)
      setRawBuild(result.state)
      setCalc(prev => calcAfterImport(prev, ids, rosterIds))
    }
    const count = result.imported.length
    const message = count ? `Applied ${count} ${count === 1 ? 'set' : 'sets'} to Build, Damage and Game Notes.` : 'No matching sets. Your team is unchanged.'
    setReceipt({ key: matchup, message: [message, ...result.skipped.map(s => s.name + ' — ' + s.reason + '.')].join(' ') })
    return result
  }

  // What the other tabs see: a chosen Build set wins over a pasted set, which wins over the defaults.
  const mine = useMemo(() => roster.map(m => {
    const b = build.chosen.includes(m.pickId) ? build.sets[m.pickId] : undefined
    if (!b) return m
    const set = buildToPokemonSet(m, b, prep, rules)
    // An invalid investment must not revert the rest of the set to an old paste.
    if (!usableSet(b, rules)) {
      return { ...m, set: { ...set, evs: {} }, fromBuild: true as const, buildSpreadInvalid: true as const }
    }
    return { ...m, set, fromBuild: true as const }
  }), [roster, build, prep, rules])
  const theirs = useMemo(() => picks.filter(p => p.teamId === opponentId).map(toMon),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [picks, opponentId, pokemonById, prep])

  // Never drop a roster entry silently: list what could not be matched or resolved.
  const warnings = useMemo(() => {
    const out: string[] = [...spreadNotes]
    if (!pokemonById || !prep) return out
    for (const m of [...mine, ...theirs]) {
      if (!m.stats) out.push(`${m.name}: not in the Pokémon catalogue, so no stats or types.`)
      else if (!prep.learnsets[m.name]) out.push(`${formatPokemonName(m.name)}: no movepool data.`)
    }
    const used = new Set(roster.map(m => m.set))
    for (const s of sets) {
      if (!used.has(s)) out.push(`Pasted ${s.name} matches no Pokémon on this team.`)
      const { unresolved } = resolveMoves(s.moves, prep)
      if (unresolved.length) out.push(`${s.name}: unknown moves ${unresolved.join(', ')}.`)
    }
    return out
  }, [mine, roster, theirs, sets, prep, pokemonById, spreadNotes])

  const sendToCalc = (pickId: string, moveId: string) => {
    const mon = theirs.find(m => m.pickId === pickId)
    if (!mon) return
    setCalc(s => ({
      ...s,
      attacker: defaultSide(mon, 'attacker', rules),
      moveId,
      spread: undefined,
      defender: s.defender && theirs.some(m => m.pickId === s.defender!.pickId) ? undefined : s.defender,
    }))
    setTab('calc')
  }

  const openPairCalc = (minePick: string, theirPick: string) => {
    const [me, them] = [mine.find(m => m.pickId === minePick), theirs.find(m => m.pickId === theirPick)]
    if (!me || !them) return
    setCalc(s => ({ ...s, attacker: defaultSide(me, 'attacker', rules), defender: defaultSide(them, 'defender', rules), moveId: undefined, spread: undefined }))
    setTab('calc')
  }

  const teamName = (id?: string) => teams.find(t => t.id === id)?.name ?? ''
  const ready = !!prep && !!pokemonById && mine.length > 0 && theirs.length > 0
  const docTeam = (id: string) => ({ id, name: teamName(id), colorIndex: teams.findIndex(t => t.id === id) })
  const costs = useMemo(() => new Map(picks.filter(p => p.cost !== undefined).map(p => [p.id, p.cost!])), [picks])
  const { rules: leagueRules } = useLeagueRules(leagueDraftId)
  const leagueValue = useMemo(() => {
    const captains = (teamId && leagueRules.teraCaptainDeclarations[teamId]?.pickIds) || []
    return { rules: leagueRules, captainNames: picks.filter(p => captains.includes(p.id)).map(p => p.pokemonName) }
  }, [leagueRules, teamId, picks])

  const meetings = fixtures.filter(f => (f.home === teamId && f.away === opponentId) || (f.home === opponentId && f.away === teamId))
  const fixture = meetings.find(f => f.status === 'scheduled' || f.status === 'in_progress') ?? meetings.at(-1)
  const bannerSide = (id: string) => ({
    name: teamName(id),
    color: getTeamColor(teams.findIndex(t => t.id === id)).hex,
    mons: picks.filter(p => p.teamId === id),
  })

  return (
    <PrepRulesProvider value={rules}>
    <LeagueRulesProvider value={leagueValue}>
    <div className="page-wide space-y-3 sm:space-y-4">
      {teamId && opponentId && (
        <VsBanner
          eyebrow={fixture ? `Match prep · Week ${fixture.week}` : 'Match prep'}
          home={bannerSide(teamId)}
          away={bannerSide(opponentId)}
          you={teamId === myTeamId ? 'home' : null}
          meta={[fixture && `Best of ${bestOfFormat({ battleFormat: fixture.format })}`]}
          privateNote="Only you can see your prep"
          // Phones: the Matchup doc lists both rosters, and these rows pushed every tool below the first screen.
          className="max-md:[&_[data-vs-strips]]:hidden"
        />
      )}
      <HQCard data-prep-toolbar className="space-y-1 py-2 sm:py-3">
        <WorkspaceSyncStatus sections={[['Your team', syncTeamChoice], ['Opponent', syncOpponentChoice], ['Imported sets', syncSets], ['Build', syncBuild], ['Damage', syncCalc], ['Threat matrix', threats.sync], ['Trainer info', syncTrainer]]} />
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <span className="min-w-0">
              <span className="text-sm font-medium"><span className="sr-only">Format</span> <span data-prep-format={rules.formatId}>{rules.label}</span></span>
            </span>
            <span className="flex shrink-0 items-center gap-1 text-sm font-medium">Change<span className="sr-only"> teams</span><ChevronDown aria-hidden className="size-4 group-open:rotate-180" /></span>
          </summary>
          <div className="py-3 grid grid-cols-[minmax(0,1fr)] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-3">
            <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">Your team
              <select className={`${HQ_SELECT} w-full`} value={teamId ?? ''} onChange={e => choose('team', e.target.value)}>
                {teams.map(t => <option key={t.id} value={t.id}>{t.name}{t.id === myTeamId ? ' (you)' : ''}</option>)}
              </select>
            </label>
            <div aria-hidden className="hidden sm:flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground sm:h-11 md:h-8">
              vs
            </div>
            <label className="flex min-w-0 flex-col gap-1 text-sm font-medium">Opponent
              <select className={`${HQ_SELECT} w-full`} value={opponentId ?? ''} onChange={e => choose('opponent', e.target.value)}>
                {teams.filter(t => t.id !== teamId).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
          </div>
        </details>

        <div className="border-t">
          <CollapsibleBlock
            title="Import team"
            icon={ClipboardPaste}
            headingLevel="h3"
            badge={sets.length ? <span data-sets-saved className="shrink-0 text-xs text-muted-foreground tabular-nums">{sets.length} {sets.length === 1 ? 'set' : 'sets'}</span> : undefined}

            bodyClassName="space-y-2 pb-2"
          >
            <p className="text-sm text-muted-foreground">Paste once for Build, Damage and Game Notes. Importing replaces your selection and updates matching sets.</p>
            <PokePasteImport key={matchup} embedded onImport={team => importTeam(team).imported.length > 0} existingPokemonNames={mine.map(m => m.name)} />
            {receipt?.key === matchup && <p role="status" className="break-words text-sm">{receipt.message}</p>}
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {sets.length
                ? <>
                    <span>Clearing the paste keeps your saved builds.</span>
                    <Button type="button" size="sm" variant="ghost" className="h-11 md:h-7" onClick={() => { setSets([]); setReceipt(undefined) }}>Clear paste</Button>
                  </>
                : null}
            </div>
          </CollapsibleBlock>
        </div>

        {warnings.length > 0 && (
          <div role="status" data-prep-warnings className="rounded-lg border border-amber-300 bg-amber-50 px-3 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            <CollapsibleBlock
              title={`Check these (${warnings.length})`}
              icon={AlertTriangle}
              headingLevel="h3"
              summary="Roster entries, moves or spreads that could not be matched."
              bodyClassName="pb-2"
            >
              <ul className="list-disc pl-6 text-sm">{warnings.map(w => <li key={w} className="break-words">{w}</li>)}</ul>
            </CollapsibleBlock>
          </div>
        )}
      </HQCard>

      {teams.length < 2 || !teamId || !opponentId ? (
        <EmptyState icon={Users} text={needTeamsText} />
      ) : (
        // Keyed by account and matchup: unsaved text in any tab (pastes, rental code) never outlives either.
        <Tabs key={matchup} value={tab} onValueChange={t => { if (isTab(t)) setTab(t) }}>
          <div className="relative rounded-xl bg-muted/60">
            <TabsList aria-label="Matchup tools" className="grid h-auto grid-cols-4 bg-transparent">
              {TAB_LABELS.filter(([v]) => primary(v) || v === tab).map(([v, label]) => (
                <TabsTrigger key={v} value={v} aria-label={label} className={primary(v) ? 'min-h-11 px-1 sm:text-sm' : 'col-span-4 min-h-11 sm:text-sm'}>
                  <span className="sm:hidden">{primary(v) ? PHONE_LABELS[v] : label}</span>
                  <span className="hidden sm:inline">{label}</span>
                </TabsTrigger>
              ))}
            </TabsList>
            <DropdownMenu>
              <DropdownMenuTrigger className="absolute right-1 top-1 flex min-h-11 w-[calc(25%-5px)] items-center justify-center gap-1 rounded-lg text-xs font-semibold hover:bg-background focus-visible:ring-2 focus-visible:ring-ring sm:text-sm">
                More <ChevronDown aria-hidden className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {TAB_LABELS.filter(([v]) => !primary(v)).map(([v, label]) => (
                  <DropdownMenuItem key={v} className="min-h-11" aria-current={v === tab ? 'true' : undefined} onSelect={() => setTab(v)}>{label}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <TabsContent value="doc" className="mt-4">
            {pokemonById
              ? <MatchupDoc myTeam={docTeam(teamId)} opponent={docTeam(opponentId)} mine={mine} theirs={theirs} costs={costs}
                  data={prep} prepError={prepError} storeKey={store} chosen={build.chosen} leagueId={leagueId} teamName={teamName}
                  threats={threats} onOpenCalc={openPairCalc} />
              : <LoadingLine text="Loading rosters…" />}
          </TabsContent>
          <TabsContent value="practice" forceMount className="mt-4 data-[state=inactive]:hidden">
            {(opened.includes('practice') || unsentPractice) &&
              <TurnPractice storage={store && matchupKeys.practice} mine={mine} theirs={theirs} data={prep} />}
          </TabsContent>
          <TabsContent value="games" forceMount className="mt-4 data-[state=inactive]:hidden">
            {(opened.includes('games') || unsentGames) && <>
              {mine.length > 0 && <div className="mb-4"><MyTeamCard mine={mine} chosen={build.chosen} /></div>}
              {mine.length && theirs.length ? <GameNotebook onBuildItemChange={updateBuildItem} onTeamImport={importTeam} chosen={build.chosen} data={prep}
                storage={store && matchupKeys.games}
                team={teamName(teamId)} opponent={teamName(opponentId)} mine={mine} theirs={theirs}
                bestOf={bestOf} fixtures={fixtures.filter(f => (f.home === teamId && f.away === opponentId) || (f.away === teamId && f.home === opponentId))} />
                : <p className="text-sm">Both teams need drafted Pokémon to take game notes.</p>}
            </>}
          </TabsContent>
          <TabsContent value="build" className="mt-4">
            {pokemonById
              ? <div className="space-y-4">
                  <MyTeamCard mine={mine} chosen={build.chosen} />
                  <PrepBuildTab onTeamImport={importTeam} roster={roster} data={prep} prepError={prepError} build={build} setBuild={setBuild} teamName={teamName(teamId)}
                    pinsOf={id => pinsFor(threats.book, id)} trainer={{ info: trainer, setInfo: setTrainer }} />
                </div>
              : <LoadingLine text="Loading rosters…" />}
          </TabsContent>
          {tab !== 'practice' && tab !== 'games' && tab !== 'doc' && tab !== 'build' && !ready && (
            <div className="mt-4">
              {prepError
                ? <p className="text-sm text-destructive">Movepool data could not load: {prepError.message}</p>
                : !prep || !pokemonById
                  ? <LoadingLine text="Loading movepools…" />
                  : <EmptyState icon={Users} text="Both teams need drafted Pokémon." />}
            </div>
          )}
          {ready && (
            <>
              <TabsContent value="moves" className="mt-4">
                <PrepMovesTab mons={theirs} data={prep} onSendToCalc={sendToCalc} />
              </TabsContent>
              <TabsContent value="types" className="mt-4">
                <PrepTypesTab mine={mine} theirs={theirs} />
              </TabsContent>
              <TabsContent value="speed" className="mt-4">
                <PrepSpeedTab mine={mine} theirs={theirs} storageKey={store} teamId={teamId} opponentId={opponentId} />
              </TabsContent>
              <TabsContent value="calc" className="mt-4">
                <div className="space-y-4">
                  <CalcHandoff mine={mine} theirs={theirs} storeKey={store} teamId={teamId} opponentId={opponentId} />
                  <PrepCalcTab mine={mine} theirs={theirs} data={prep} state={calc} setState={setCalc} threats={threats} />
                </div>
              </TabsContent>
            </>
          )}
        </Tabs>
      )}

      <p className="text-xs text-muted-foreground">Inspired by TeamBirb / ScicleX&apos;s Master Prep Doc.</p>
    </div>
    </LeagueRulesProvider>
    </PrepRulesProvider>
  )
}

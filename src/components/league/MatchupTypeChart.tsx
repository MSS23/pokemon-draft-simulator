'use client'

import { useState } from 'react'
import { Gauge, Shield } from 'lucide-react'
import { PokemonSprite } from '@/components/ui/pokemon-sprite'
import { Cell } from '@/components/league/prep/PrepTypesTab'
import { LADDER_CAP_DESKTOP, LADDER_CAP_MOBILE } from '@/components/league/prep/PrepSpeedTab'
import { DESKTOP_QUERY, HQCard, SectionHeader, ShowMoreButton, STATUS_FILL, TypeChip } from '@/components/team-hq/ui'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { teamTypeChart } from '@/lib/prep/type-matchups'
import type { MatchupMon, MatchupTeams } from '@/lib/matchup-calc'
import { cn } from '@/lib/utils'
import { formatPokemonName } from '@/utils/pokemon'

export type TypeChartMon = MatchupMon & { abilities: string[] }

type Verdict = 'resist' | 'ntrl' | 'weak'

/** The sheet's OVR. WEAK rule: resists (immunities included) against weaknesses; more resists = resist, equal = ntrl. */
export const typeVerdict = (weak: number, resist: number): Verdict => (resist > weak ? 'resist' : resist === weak ? 'ntrl' : 'weak')

const VERDICT_CLASS: Record<Verdict, string> = {
  resist: STATUS_FILL.good,
  ntrl: 'text-muted-foreground',
  weak: STATUS_FILL.bad,
}

function SideChart({ title, badge, mons }: { title: string; badge: string; mons: TypeChartMon[] }) {
  const typed = mons.filter(m => m.types.length)
  const { rows } = teamTypeChart(typed.map(m => ({ name: m.name, types: m.types, abilities: m.abilities })))
  return (
    <section aria-label={`${title} type chart`} className="min-w-0">
      <SectionHeader
        className="mb-2"
        as="h4"
        title={<span className={cn('inline-block max-w-full rounded-full px-2 py-0.5 align-middle break-words', badge)}>{title}</span>}
        hint={`${typed.length} Pokémon, by attacking type`}
      />
      {/* relative: makes this box the containing block of the absolute sr-only labels, so it clips them; static, they widened the page at 360px. */}
      <div tabIndex={0} role="group" aria-label="Scrollable table" className="relative min-w-0 max-w-full overflow-x-auto">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr>
              <th scope="col" className="sticky left-0 z-10 w-[5rem] min-w-[5rem] max-w-[5rem] bg-card px-1 py-1 text-left font-semibold text-muted-foreground">Attack</th>
              <th scope="col" className="sticky left-[5rem] z-10 w-7 min-w-7 max-w-7 bg-card px-0.5 text-right font-semibold text-muted-foreground" title="Weak">W</th>
              <th scope="col" className="sticky left-[6.75rem] z-10 w-7 min-w-7 max-w-7 bg-card px-0.5 text-right font-semibold text-muted-foreground" title="Resist or immune">R</th>
              <th scope="col" className="sticky left-[8.5rem] z-10 w-[3.5rem] min-w-[3.5rem] max-w-[3.5rem] bg-card px-0.5 font-semibold text-muted-foreground border-r">Overall</th>
              {typed.map(m => (
                <th key={m.pickId} scope="col" className="px-0.5 py-1 font-normal" title={formatPokemonName(m.name)}>
                  <PokemonSprite pokemonId={m.pokemonId} pokemonName={m.name} className="w-7 h-7 object-contain mx-auto" />
                  <span className="sr-only">{formatPokemonName(m.name)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(r => {
              const verdict = typeVerdict(r.weak, r.resist)
              return (
                <tr key={r.type} data-type={r.type}>
                  <th scope="row" className="sticky left-0 z-10 w-[5rem] min-w-[5rem] max-w-[5rem] bg-card px-1 py-0.5 text-left">
                    <TypeChip type={r.type} className="w-[4.5rem] text-center" />
                  </th>
                  <td className={cn('sticky left-[5rem] z-10 w-7 min-w-7 max-w-7 bg-card px-0.5 text-right tabular-nums font-semibold', r.weak >= 3 && 'text-red-700 dark:text-red-400')}>{r.weak}</td>
                  <td className="sticky left-[6.75rem] z-10 w-7 min-w-7 max-w-7 bg-card px-0.5 text-right tabular-nums">{r.resist}</td>
                  <td className="sticky left-[8.5rem] z-10 w-[3.5rem] min-w-[3.5rem] max-w-[3.5rem] bg-card px-0.5 text-center border-r">
                    <span data-verdict className={cn('block rounded px-0.5 font-semibold', VERDICT_CLASS[verdict])}>{verdict}</span>
                  </td>
                  {r.cells.map((c, i) => <Cell key={typed[i].pickId} cell={c} />)}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {typed.length < mons.length && (
        <p className="pt-2 text-xs text-amber-700 dark:text-amber-400">
          Left out, types unknown: {mons.filter(m => !m.types.length).map(m => formatPokemonName(m.name)).join(', ')}
        </p>
      )}
    </section>
  )
}

/** Both rosters by base Speed, fastest first: 12 on phones, 20 from md, then "Show all N". */
function SpeedList({ mons, teams }: { mons: TypeChartMon[]; teams: MatchupTeams }) {
  const desktop = useMediaQuery(DESKTOP_QUERY)
  const [all, setAll] = useState(false)
  const fast = mons.filter(m => m.stats).sort((a, b) => b.stats!.spe - a.stats!.spe)
  const cap = desktop ? LADDER_CAP_DESKTOP : LADDER_CAP_MOBILE
  const shown = all ? fast : fast.slice(0, cap)
  return (
    <section aria-label="Speed" className="min-w-0 xl:w-52">
      <SectionHeader className="mb-2" as="h4" icon={Gauge} title="Base Speed" hint="Fastest first" />
      <ol className="space-y-0.5 text-xs">
        {shown.map(m => (
          <li key={m.pickId} className="flex items-center gap-1.5">
            <span className={cn('h-2 w-2 shrink-0 rounded-full', teams[m.side].badge)} aria-hidden />
            <PokemonSprite pokemonId={m.pokemonId} pokemonName={m.name} className="w-6 h-6 object-contain shrink-0" />
            <span className="min-w-0 flex-1 truncate">{formatPokemonName(m.name)}<span className="sr-only"> ({teams[m.side].name})</span></span>
            <span className="w-8 text-right tabular-nums font-semibold">{m.stats!.spe}</span>
          </li>
        ))}
      </ol>
      {fast.length > cap && (
        <ShowMoreButton className="mt-2" expanded={all} hidden={fast.length - cap} allLabel={`Show all ${fast.length}`} onToggle={() => setAll(a => !a)} />
      )}
    </section>
  )
}

/**
 * The sheet's TYPE CHART: my defence chart | Speed | opponent's defence chart, ability-aware
 * (typeCell in src/lib/prep/type-matchups.ts). W / R / Overall sit right after the type column and stay
 * put while the Pokemon columns scroll. Stacks below xl, speed list between the charts.
 */
export function MatchupTypeChart({ mons, teams, mySide = 'home' }: { mons: TypeChartMon[]; teams: MatchupTeams; mySide?: MatchupMon['side'] }) {
  const theirSide = mySide === 'home' ? 'away' : 'home'
  return (
    <HQCard className="mb-6 space-y-4">
      <SectionHeader
        icon={Shield}
        as="h3"
        title="Type chart"
        hint="Damage each attacking type does to each Pokémon. W = weak, R = resist or immune; Overall is resist when resists outnumber weaknesses, ntrl when equal. * One of its possible abilities changes this (hover for which); starred cells are counted by type only."
      />
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
          <SideChart title={teams[mySide].name} badge={teams[mySide].badge} mons={mons.filter(m => m.side === mySide)} />
          <SpeedList mons={mons} teams={teams} />
          <SideChart title={teams[theirSide].name} badge={teams[theirSide].badge} mons={mons.filter(m => m.side === theirSide)} />
        </div>
        <p className="text-[11px] text-muted-foreground">Inspired by TeamBirb / ScicleX&apos;s Master Prep Doc.</p>
    </HQCard>
  )
}

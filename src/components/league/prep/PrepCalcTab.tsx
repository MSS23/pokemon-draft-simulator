'use client'

import { ArrowLeftRight, Calculator, Table2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Eyebrow, HQCard, MoveChip, SectionHeader, StatusPill } from '@/components/team-hq/ui'
import { damageRange, type BaseStats, type StatKey } from '@/lib/matchup-calc'
import {
  abilityName, CHAMPIONS, championsStat, NATURE_NAMES, natureMod, spreadError, type StatPoints,
} from '@/lib/prep/champions-stats'
import { autoWeather, commanderBoosts, type Weather } from '@/lib/prep/field'
import { koText } from '@/lib/prep/ko'
import { resolveMoves } from '@/lib/prep/flags'
import type { PrepData, PrepMon, PrepMove } from '@/lib/prep/types'
import { formatPokemonName } from '@/utils/pokemon'
import { cn } from '@/lib/utils'
import { MonLabel, selectClass, SideTag } from './shared'

const STATS: { key: StatKey; label: string }[] = [
  { key: 'hp', label: 'HP' }, { key: 'atk', label: 'Atk' }, { key: 'def', label: 'Def' },
  { key: 'spa', label: 'SpA' }, { key: 'spd', label: 'SpD' }, { key: 'spe', label: 'Spe' },
]
const WEATHERS: Weather[] = ['Sun', 'Rain', 'Sand', 'Snow']

export interface CalcSideState {
  pickId: string
  sp: StatPoints
  nature: string
  ability: string
  /** Stages on the attacking stat (attacker) or the defending stat (defender). */
  boost: number
}

export interface CalcState {
  attacker?: CalcSideState
  defender?: CalcSideState
  moveId?: string
  /** 'auto' follows Drought, Drizzle, Sand Stream and Snow Warning on the field. */
  weather: 'auto' | 'none' | Weather
  /** Unset: follow the move (spread moves get x0.75 in doubles). */
  spread?: boolean
}

export const EMPTY_CALC: CalcState = { weather: 'auto' }

/** The Build or pasted set when there is one, otherwise max offence (attacker) or max bulk (defender). */
export function defaultSide(mon: PrepMon, role: 'attacker' | 'defender'): CalcSideState {
  const ability = mon.set?.ability ?? mon.abilities[0] ?? ''
  if (mon.set) {
    const sp = Object.fromEntries(Object.entries(mon.set.evs).filter(([, v]) => v > 0)) as StatPoints
    return { pickId: mon.pickId, sp, nature: mon.set.nature ?? 'Serious', ability, boost: 0 }
  }
  if (role === 'defender') return { pickId: mon.pickId, sp: { hp: 32, def: 17, spd: 17 }, nature: 'Serious', ability, boost: 0 }
  const physical = (mon.stats?.atk ?? 0) >= (mon.stats?.spa ?? 0)
  return {
    pickId: mon.pickId,
    sp: physical ? { atk: 32, spe: 32, hp: 2 } : { spa: 32, spe: 32, hp: 2 },
    nature: physical ? 'Adamant' : 'Modest',
    ability,
    boost: 0,
  }
}

const finalStat = (mon: PrepMon, s: CalcSideState, stat: StatKey) =>
  mon.stats ? championsStat(stat, mon.stats[stat], s.sp[stat] ?? 0, natureMod(s.nature, stat)) : 0

/** Damaging moves: the pasted ones first, then the rest of the movepool by name. */
function damagingMoves(mon: PrepMon, data: PrepData): string[] {
  const pasted = mon.set ? resolveMoves(mon.set.moves, data).ids : []
  const rest = (data.learnsets[mon.name]?.moves ?? []).filter(id => !pasted.includes(id))
    .sort((a, b) => (data.moves[a]?.name ?? a).localeCompare(data.moves[b]?.name ?? b))
  return [...pasted, ...rest].filter(id => data.moves[id] && data.moves[id].category !== 'Status')
}

/** Moves for the quick sheet: the pasted set, or the strongest move of each of the Pokemon's types. */
function sheetMoves(mon: PrepMon, data: PrepData): string[] {
  if (mon.set) return resolveMoves(mon.set.moves, data).ids.filter(id => data.moves[id].category !== 'Status')
  return mon.types.flatMap(t => {
    const best = damagingMoves(mon, data)
      .filter(id => data.moves[id].type.toLowerCase() === t)
      .sort((a, b) => data.moves[b].basePower - data.moves[a].basePower)[0]
    return best ? [best] : []
  })
}

interface Ctx {
  data: PrepData
  attacker: PrepMon
  attackerState: CalcSideState
  attackerTeam: PrepMon[]
  defender: PrepMon
  defenderState: CalcSideState
  defenderTeam: PrepMon[]
}

/** One calc through damageRange, with Commander, the manual boost, weather and spread. */
function runCalc(ctx: Ctx, move: PrepMove, weather: Weather | undefined, spread: boolean) {
  const { attacker, attackerState: a, defender, defenderState: d } = ctx
  if (!attacker.stats || !defender.stats || move.category === 'Status') return null
  const atkKey = move.category === 'Physical' ? 'atk' : 'spa'
  const defKey = move.category === 'Physical' ? 'def' : 'spd'
  const boosts = (mon: PrepMon, team: PrepMon[], key: 'atk' | 'def' | 'spa' | 'spd', manual: number) => {
    const b: Partial<Omit<BaseStats, 'hp'>> = { ...commanderBoosts(mon.name, team.map(m => m.name)) }
    b[key] = Math.max(-6, Math.min(6, (b[key] ?? 0) + manual))
    return b
  }
  return damageRange({
    attacker: { types: attacker.types, stats: attacker.stats, ability: abilityName(a.ability), sp: a.sp, nature: a.nature, boosts: boosts(attacker, ctx.attackerTeam, atkKey, a.boost) },
    defender: { types: defender.types, stats: defender.stats, ability: abilityName(d.ability), sp: d.sp, nature: d.nature, boosts: boosts(defender, ctx.defenderTeam, defKey, d.boost) },
    power: move.basePower,
    category: move.category,
    moveType: move.type.toLowerCase(),
    spread,
    weather,
    maxOffence: false,
    maxBulk: false,
  })
}

function SideEditor({ title, role, mon, state, onChange }: {
  title: string
  role: 'attacker' | 'defender'
  mon: PrepMon
  state: CalcSideState
  onChange: (s: CalcSideState) => void
}) {
  const used = Object.values(state.sp).reduce((n, v) => n + (v ?? 0), 0)
  const error = spreadError(state.sp)
  const setSp = (stat: StatKey, raw: number) => {
    const others = used - (state.sp[stat] ?? 0)
    const v = Math.max(0, Math.min(CHAMPIONS.spPerStat, CHAMPIONS.spTotal - others, Math.floor(raw) || 0))
    onChange({ ...state, sp: { ...state.sp, [stat]: v } })
  }
  return (
    <div className="min-w-0 rounded-lg border p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <Eyebrow as="span">{title}</Eyebrow>
          {mon.fromBuild && <StatusPill tone="good">From your Build{mon.set?.item ? `: ${mon.set.item}` : ''}</StatusPill>}
        </span>
        <span className={cn('text-xs tabular-nums', used > CHAMPIONS.spTotal ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground')}>{used} / {CHAMPIONS.spTotal} SP</span>
      </div>
      <div className="grid grid-cols-6 gap-1">
        {STATS.map(({ key, label }) => (
          <label key={key} className="flex flex-col items-center gap-0.5 text-xs">
            <span className="text-muted-foreground">{label}</span>
            <input
              type="number" min={0} max={CHAMPIONS.spPerStat} inputMode="numeric"
              aria-label={`${label} Stat Points`}
              value={state.sp[key] ?? 0}
              onChange={e => setSp(key, Number(e.target.value))}
              className="h-11 md:h-8 w-full min-w-0 rounded-md border border-input bg-background px-0.5 text-center text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <span className="text-base font-bold tabular-nums">{finalStat(mon, state, key)}</span>
          </label>
        ))}
      </div>
      {error && <p className="text-xs text-red-700 dark:text-red-400">{error}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">Nature
          <select className={selectClass} value={state.nature} onChange={e => onChange({ ...state, nature: e.target.value })}>
            {NATURE_NAMES.map(n => <option key={n}>{n}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">Ability
          <select className={selectClass} value={state.ability} onChange={e => onChange({ ...state, ability: e.target.value })}>
            {[...new Set([state.ability, ...mon.abilities])].filter(Boolean).map(a => <option key={a}>{a}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">{role === 'attacker' ? 'Attack boost' : 'Defence boost'}
          <select className={selectClass} value={state.boost} onChange={e => onChange({ ...state, boost: Number(e.target.value) })}>
            {Array.from({ length: 13 }, (_, i) => i - 6).map(b => <option key={b} value={b}>{b > 0 ? `+${b}` : b}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap gap-1">
        <Button type="button" size="sm" variant="outline" className="h-11 md:h-7 text-xs" onClick={() => onChange({ ...defaultSide({ ...mon, set: undefined }, 'attacker'), ability: state.ability })}>Max offence</Button>
        <Button type="button" size="sm" variant="outline" className="h-11 md:h-7 text-xs" onClick={() => onChange({ ...state, sp: { hp: 32, def: 32, spd: 2 }, nature: 'Bold' })}>Max physical bulk</Button>
        <Button type="button" size="sm" variant="outline" className="h-11 md:h-7 text-xs" onClick={() => onChange({ ...state, sp: { hp: 32, spd: 32, def: 2 }, nature: 'Calm' })}>Max special bulk</Button>
        {mon.set && <Button type="button" size="sm" variant="outline" className="h-11 md:h-7 text-xs" onClick={() => onChange(defaultSide(mon, role))}>{mon.fromBuild ? 'Build set' : 'Pasted set'}</Button>}
      </div>
    </div>
  )
}

interface Props {
  mine: PrepMon[]
  theirs: PrepMon[]
  data: PrepData
  state: CalcState
  setState: (s: CalcState | ((prev: CalcState) => CalcState)) => void
}

/** View 4: damage calc through damageRange (src/lib/matchup-calc.ts), plus a quick sheet. */
export function PrepCalcTab({ mine, theirs, data, state, setState }: Props) {
  const all = [...mine, ...theirs].filter(m => m.stats)
  const find = (pickId?: string) => all.find(m => m.pickId === pickId)
  const teamOf = (mon: PrepMon) => (mine.includes(mon) ? mine : theirs)
  const sideOf = (mon: PrepMon): 'you' | 'them' => (mine.includes(mon) ? 'you' : 'them')

  const attacker = find(state.attacker?.pickId) ?? mine.find(m => m.stats) ?? all[0]
  const defender = find(state.defender?.pickId) ?? (mine.includes(attacker) ? theirs : mine).find(m => m.stats) ?? all.find(m => m !== attacker) ?? attacker
  if (!attacker || !defender) return <p className="text-sm text-muted-foreground">Pick two teams with known Pokémon to use the calc.</p>

  const attackerState = state.attacker?.pickId === attacker.pickId ? state.attacker : defaultSide(attacker, 'attacker')
  const defenderState = state.defender?.pickId === defender.pickId ? state.defender : defaultSide(defender, 'defender')
  const moves = damagingMoves(attacker, data)
  const moveId = state.moveId && moves.includes(state.moveId) ? state.moveId : moves[0]
  const move = moveId ? data.moves[moveId] : undefined

  const speedOf = (mon: PrepMon, s: CalcSideState) => finalStat(mon, s, 'spe')
  const auto = autoWeather([
    { ability: attackerState.ability, speed: speedOf(attacker, attackerState) },
    { ability: defenderState.ability, speed: speedOf(defender, defenderState) },
  ])
  const weather = state.weather === 'auto' ? auto : state.weather === 'none' ? undefined : state.weather
  const spread = state.spread ?? move?.spread ?? false
  const ctx: Ctx = { data, attacker, attackerState, attackerTeam: teamOf(attacker), defender, defenderState, defenderTeam: teamOf(defender) }
  const result = move ? runCalc(ctx, move, weather, spread) : null
  const commander = [attacker, defender].filter(m => commanderBoosts(m.name, teamOf(m).map(t => t.name)))

  const pickMon = (role: 'attacker' | 'defender', pickId: string) => {
    const mon = find(pickId)
    if (mon) setState(s => ({ ...s, [role]: defaultSide(mon, role) }))
  }
  const option = (m: PrepMon) => <option key={m.pickId} value={m.pickId}>{formatPokemonName(m.name)}</option>
  const monSelect = (role: 'attacker' | 'defender', value: string) => (
    <select aria-label={role === 'attacker' ? 'Attacker' : 'Defender'} className={cn(selectClass, 'w-full')} value={value} onChange={e => pickMon(role, e.target.value)}>
      <optgroup label="You">{mine.filter(m => m.stats).map(option)}</optgroup>
      <optgroup label="Them">{theirs.filter(m => m.stats).map(option)}</optgroup>
    </select>
  )

  const hpLeftMin = result ? Math.max(0, 100 - result.maxPercent) : 100
  const hpLeftMax = result ? Math.max(0, 100 - result.minPercent) : 100
  const sheetIds = sheetMoves(attacker, data)
  const targets = (mine.includes(attacker) ? theirs : mine).filter(m => m.stats)
  const hits = move?.multihit

  return (
    <div className="space-y-4">
      <HQCard className="space-y-4">
        <SectionHeader icon={Calculator} as="h3" title="Damage calc" hint="Level 50, Champions Stat Points. Pick an attacker and a defender." />
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start">
            <div className="min-w-0 space-y-2">
              <div className="flex items-center gap-2"><MonLabel mon={attacker} size="w-10 h-10" className="text-base font-semibold flex-1" /><SideTag side={sideOf(attacker)} /></div>
              {monSelect('attacker', attacker.pickId)}
              <SideEditor title="Attacker" role="attacker" mon={attacker} state={attackerState} onChange={s => setState(p => ({ ...p, attacker: s }))} />
            </div>
            <Button
              type="button" variant="outline" size="icon" className="mx-auto h-11 w-11 md:h-9 md:w-9 lg:mt-14" aria-label="Swap attacker and defender"
              onClick={() => setState(s => ({ ...s, attacker: { ...defenderState, boost: 0 }, defender: { ...attackerState, boost: 0 }, moveId: undefined }))}
            >
              <ArrowLeftRight className="h-4 w-4" />
            </Button>
            <div className="min-w-0 space-y-2">
              <div className="flex items-center gap-2"><MonLabel mon={defender} size="w-10 h-10" className="text-base font-semibold flex-1" /><SideTag side={sideOf(defender)} /></div>
              {monSelect('defender', defender.pickId)}
              <SideEditor title="Defender" role="defender" mon={defender} state={defenderState} onChange={s => setState(p => ({ ...p, defender: s }))} />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:flex sm:flex-wrap sm:items-end">
            <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">Move
              <select className={cn(selectClass, 'w-full sm:w-56')} value={moveId ?? ''} onChange={e => setState(s => ({ ...s, moveId: e.target.value, spread: undefined }))}>
                {moves.map(id => <option key={id} value={id}>{data.moves[id].name}</option>)}
              </select>
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">Weather
              <select className={cn(selectClass, 'w-full sm:w-auto')} value={state.weather} onChange={e => setState(s => ({ ...s, weather: e.target.value as CalcState['weather'] }))}>
                <option value="auto">Auto{auto ? ` (${auto})` : ' (none)'}</option>
                <option value="none">None</option>
                {WEATHERS.map(w => <option key={w}>{w}</option>)}
              </select>
            </label>
            <label className="flex min-h-11 md:min-h-8 items-center gap-2 text-sm">
              <input type="checkbox" checked={spread} onChange={e => setState(s => ({ ...s, spread: e.target.checked }))} />
              Spread in doubles (×0.75)
            </label>
          </div>
          {move && (
            <p className="text-sm flex flex-wrap items-center gap-2">
              <MoveChip name={move.name} type={move.type} />
              <span className="text-muted-foreground">{move.category} · {move.basePower || '—'} BP · {move.shortDesc}</span>
            </p>
          )}
          {(commander.length > 0 || (state.weather === 'auto' && auto)) && (
            <p className="flex flex-wrap gap-2 text-xs">
              {commander.map(m => <StatusPill key={m.pickId} tone="warn">Commander +2 applied: {formatPokemonName(m.name)}</StatusPill>)}
              {state.weather === 'auto' && auto && <StatusPill tone="neutral">{auto}: auto</StatusPill>}
            </p>
          )}

          {move && move.basePower === 0 && <p className="text-sm text-amber-700 dark:text-amber-400">{move.name} has no fixed power, so the calc cannot price it.</p>}
          {result && move && move.basePower > 0 && (
            <div data-calc-result className="rounded-lg border bg-muted/50 p-3 sm:p-4 space-y-2" aria-live="polite">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span className="text-2xl sm:text-3xl font-bold tabular-nums">{result.minPercent}% – {result.maxPercent}%</span>
                <span className="text-sm text-muted-foreground tabular-nums">{result.min}–{result.max} of {result.defenderHp} HP</span>
                <span className="text-sm font-semibold">{koText(result.min, result.max, result.defenderHp)}</span>
              </div>
              <div className="relative h-3 w-full rounded-full bg-red-200 dark:bg-red-950 overflow-hidden" role="img" aria-label={`${hpLeftMin.toFixed(1)}% to ${hpLeftMax.toFixed(1)}% HP left`}>
                <div className="absolute inset-y-0 left-0 bg-amber-400" style={{ width: `${hpLeftMax}%` }} />
                <div className="absolute inset-y-0 left-0 bg-green-500" style={{ width: `${hpLeftMin}%` }} />
              </div>
              {hits && <p className="text-xs text-muted-foreground">Per hit. {move.name} hits {hits[0] === hits[1] ? hits[0] : `${hits[0]}–${hits[1]}`} times.</p>}
              <p className="text-xs text-muted-foreground">No items, crits, burn, screens, terrain or Helping Hand.</p>
            </div>
          )}
      </HQCard>

      <HQCard className="space-y-3">
        <SectionHeader
          icon={Table2}
          as="h3"
          title={`Quick sheet: ${formatPokemonName(attacker.name)} into ${sideOf(attacker) === 'you' ? 'their' : 'your'} team`}
          hint={`${attacker.set ? 'Pasted moves.' : 'Strongest move of each of its types.'} Targets use their pasted set or max bulk (32 HP / 17 Def / 17 SpD).`}
        />
        <div className="relative min-w-0 max-w-full overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr>
                <th scope="col" className="sticky left-0 z-10 bg-card px-3 py-2 text-left text-xs font-semibold text-muted-foreground border-b">Target</th>
                {sheetIds.map(id => (
                  <th key={id} scope="col" className="px-2 py-2 text-right border-b"><MoveChip name={data.moves[id].name} type={data.moves[id].type} /></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {targets.map(t => {
                const tState = t.pickId === defender.pickId ? defenderState : defaultSide(t, 'defender')
                return (
                  <tr key={t.pickId} className="border-b last:border-b-0">
                    <th scope="row" className="sticky left-0 z-10 bg-card px-3 py-1.5 text-left font-medium"><MonLabel mon={t} size="w-7 h-7" /></th>
                    {sheetIds.map(id => {
                      const m = data.moves[id]
                      const w = state.weather === 'auto'
                        ? autoWeather([{ ability: attackerState.ability, speed: speedOf(attacker, attackerState) }, { ability: tState.ability, speed: speedOf(t, tState) }])
                        : weather
                      const r = m.basePower > 0 ? runCalc({ ...ctx, defender: t, defenderState: tState }, m, w, m.spread) : null
                      return (
                        <td key={id} className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
                          {r ? <><span className={cn('font-semibold', r.minPercent >= 100 && 'text-red-600 dark:text-red-400')}>{r.minPercent}–{r.maxPercent}%</span> <span className="text-xs text-muted-foreground">{koText(r.min, r.max, r.defenderHp).replace('Guaranteed ', '').replace('Possible ', '~')}</span></> : '—'}
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {sheetIds.length === 0 && <p className="text-sm text-muted-foreground">No damaging moves to show.</p>}
      </HQCard>
    </div>
  )
}

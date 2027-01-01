'use client'

import { ArrowLeftRight, Calculator, Pin, Table2 } from 'lucide-react'
import { CalcConditions } from '../CalcConditions'
import { battleConditions, updateBattle, type BattleState } from '@/lib/prep/battle-conditions'
import { CalcItem } from '../CalcItem'
import { Button } from '@/components/ui/button'
import { Eyebrow, HQCard, MoveChip, SectionHeader, StatusPill } from '@/components/team-hq/ui'
import { damageRange, type BaseStats, type StatKey } from '@/lib/matchup-calc'
import { usePrepRules } from '@/components/prep/PrepRulesContext'
import { autoWeather, commanderBoosts, type Weather } from '@/lib/prep/field'
import { koText } from '@/lib/prep/ko'
import { hitsText, pairKey, pinLine, pinState } from '@/lib/prep/threat-matrix'
import type { ThreatBookState } from '@/components/prep/useThreatBook'
import { expandHiddenPower, resolveMoves } from '@/lib/prep/flags'
import type { Investment, PrepRules, StatSystem } from '@/lib/prep/format-rules'
import { abilityName, computeStat, investedTotal, NATURE_NAMES, natureMod, spreadError, TERA_TYPES, toEvs } from '@/lib/prep/stats'
import { readSpread, type Spread } from '@/lib/prep/team-builder'
import type { PrepData, PrepMon, PrepMove } from '@/lib/prep/types'
import { formatPokemonName } from '@/utils/pokemon'
import { cn } from '@/lib/utils'
import { MonLabel, selectClass, SideTag } from './shared'

const STATS: { key: StatKey; label: string }[] = [
  { key: 'hp', label: 'HP' }, { key: 'atk', label: 'Atk' }, { key: 'def', label: 'Def' },
  { key: 'spa', label: 'SpA' }, { key: 'spd', label: 'SpD' }, { key: 'spe', label: 'Spe' },
]

export interface CalcSideState extends Spread {
  buildStats?: string
  /** Local experiment, valid until the linked set changes its item. */
  itemTest?: { source: string; value: string }
  pickId: string
  nature: string
  ability: string
  /** Stages on the attacking stat (attacker) or the defending stat (defender). */
  boost: number
  /** Set while Terastallized (formats with Tera only). */
  tera?: string
}

export interface CalcState {
  battle?: BattleState
  /** The unit the spreads were saved in; missing = Stat Points (older saves). */
  statSystem?: StatSystem
  attacker?: CalcSideState
  defender?: CalcSideState
  buildMoves?: string
  preferredPick?: string
  moveId?: string
  /** 'auto' follows Drought, Drizzle, Sand Stream and Snow Warning on the field. */
  weather: 'auto' | 'none' | Weather
  /** Unset: follow the move (spread moves get x0.75 in doubles). */
  spread?: boolean
}

/** Read new defaults from the shared team, leaving the opponent and field intact. */
export function calcAfterImport(state: CalcState, importedIds: string[], myIds = importedIds): CalcState {
  if (!importedIds.length) return state
  const swapped = state.attacker && !myIds.includes(state.attacker.pickId)
  const own = swapped ? state.defender : state.attacker
  const preferredPick = own && importedIds.includes(own.pickId) ? own.pickId : importedIds[0]
  if (swapped) return { ...state, preferredPick, defender: undefined }
  return {
    ...state, preferredPick, attacker: undefined, moveId: undefined, spread: undefined,
    defender: state.defender && myIds.includes(state.defender.pickId) ? undefined : state.defender,
  }
}

/** Any stored value -> a calc state under these rules: spreads converted to the format's unit, Tera and weather it lacks dropped. */
export function readCalc(raw: unknown, rules: PrepRules): CalcState {
  const s = (raw && typeof raw === 'object' ? raw : {}) as CalcState
  const from: StatSystem = s.statSystem === 'ev' ? 'ev' : 'sp'
  const side = (v: (CalcSideState & { sp?: unknown }) | undefined): CalcSideState | undefined => v && typeof v === 'object' ? {
    pickId: String(v.pickId),
    buildStats: v.buildStats,
    itemTest: typeof v.itemTest?.value === 'string' && typeof v.itemTest.source === 'string' ? v.itemTest : undefined,
    ...readSpread(v, from, rules),
    nature: String(v.nature ?? 'Serious'),
    ability: String(v.ability ?? ''),
    boost: Number(v.boost) || 0,
    ...(rules.tera && v.tera && { tera: v.tera }),
  } : undefined
  return {
    ...s,
    statSystem: rules.statSystem,
    attacker: side(s.attacker),
    defender: side(s.defender),
    weather: s.weather === 'Snow' || s.weather === 'Hail' ? rules.snow : s.weather ?? 'auto',
  }
}

// Calc experiments remain valid until the corresponding Build fields change.
function buildStats(mon: PrepMon) {
  const set = mon.fromBuild && mon.set
  return set ? JSON.stringify([set.nature, set.ability, ...STATS.map(({ key }) => set.evs[key] ?? 0)]) : undefined
}

function heldItem(mon: PrepMon, state: CalcSideState) {
  const source = mon.set?.item ?? ''
  return state.itemTest?.source === source ? state.itemTest.value : source
}

function currentSide(saved: CalcSideState | undefined, mon: PrepMon, role: 'attacker' | 'defender', rules: PrepRules) {
  if (saved?.pickId !== mon.pickId) return defaultSide(mon, role, rules)
  if (saved.buildStats === buildStats(mon)) return saved
  return { ...defaultSide(mon, role, rules), boost: saved.boost, tera: saved.tera, itemTest: saved.itemTest }
}

/** The Build or pasted set when there is one, otherwise max offence (attacker) or max bulk (defender). */
export function defaultSide(mon: PrepMon, role: 'attacker' | 'defender', rules: PrepRules): CalcSideState {
  const ability = mon.set?.ability ?? mon.abilities[0] ?? ''
  if (mon.set) {
    const invest = Object.fromEntries(Object.entries(mon.set.evs).filter(([, v]) => v > 0)) as Investment
    return { pickId: mon.pickId, buildStats: buildStats(mon), invest, nature: mon.set.nature ?? 'Serious', ability, boost: 0 }
  }
  if (role === 'defender') return { pickId: mon.pickId, invest: rules.spreads.bulk, nature: 'Serious', ability, boost: 0 }
  const physical = (mon.stats?.atk ?? 0) >= (mon.stats?.spa ?? 0)
  return {
    pickId: mon.pickId,
    invest: physical ? rules.spreads.physical : rules.spreads.special,
    nature: physical ? 'Adamant' : 'Modest',
    ability,
    boost: 0,
  }
}

const finalStat = (rules: PrepRules, mon: PrepMon, s: CalcSideState, stat: StatKey) =>
  mon.stats ? computeStat(rules, stat, mon.stats[stat], s.invest[stat] ?? 0, natureMod(s.nature, stat)) : 0

/** Damaging moves: the pasted ones first, then the rest of the movepool by name. */
function damagingMoves(mon: PrepMon, data: PrepData): string[] {
  const pasted = mon.set ? resolveMoves(mon.set.moves, data).ids : []
  const rest = expandHiddenPower(data.learnsets[mon.name]?.moves ?? [], data).filter(id => !pasted.includes(id))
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
  conditions: ReturnType<typeof battleConditions>
  rules: PrepRules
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
  const { rules, attacker, attackerState: a, defender, defenderState: d } = ctx
  if (!attacker.stats || !defender.stats || move.category === 'Status') return null
  // Tera Blast takes the Tera type and the higher attacking stat while Terastallized.
  const teraBlast = move.name === 'Tera Blast' ? a.tera : undefined
  const category = teraBlast ? (finalStat(rules, attacker, a, 'atk') > finalStat(rules, attacker, a, 'spa') ? 'Physical' : 'Special') : move.category
  const atkKey = category === 'Physical' ? 'atk' : 'spa'
  const defKey = category === 'Physical' || ['Psyshock', 'Psystrike', 'Secret Sword'].includes(move.name) ? 'def' : 'spd'
  const boosts = (mon: PrepMon, team: PrepMon[], key: 'atk' | 'def' | 'spa' | 'spd', manual: number) => {
    const b: Partial<Omit<BaseStats, 'hp'>> = { ...(rules.doubles && commanderBoosts(mon.name, team.map(m => m.name))) }
    b[key] = Math.max(-6, Math.min(6, (b[key] ?? 0) + manual))
    return b
  }
  return damageRange({
    ...ctx.conditions,
    doubles: rules.doubles,
    attacker: { name: attacker.name, item: heldItem(attacker, a), types: attacker.types, stats: attacker.stats, ability: abilityName(a.ability), evs: toEvs(rules, a.invest), nature: a.nature, teraType: a.tera, boosts: boosts(attacker, ctx.attackerTeam, atkKey, a.boost) },
    defender: { name: defender.name, item: heldItem(defender, d), types: defender.types, stats: defender.stats, ability: abilityName(d.ability), evs: toEvs(rules, d.invest), nature: d.nature, teraType: d.tera, boosts: boosts(defender, ctx.defenderTeam, defKey, d.boost) },
    gen: rules.gen,
    level: rules.level,
    moveName: move.name,
    power: teraBlast === 'Stellar' ? 100 : move.basePower,
    category,
    moveType: (teraBlast ?? move.type).toLowerCase(),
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
  const rules = usePrepRules()
  const item = heldItem(mon, state)
  const source = mon.set?.item ?? ''
  const used = investedTotal(state.invest)
  const error = spreadError(rules, state.invest)
  const setInvest = (stat: StatKey, raw: number) => {
    const others = used - (state.invest[stat] ?? 0)
    const v = Math.max(0, Math.min(rules.perStat, rules.total - others, Math.floor(raw) || 0))
    onChange({ ...state, invest: { ...state.invest, [stat]: v }, original: undefined })
  }
  return (
    <div className="min-w-0 rounded-lg border p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <Eyebrow as="span">{title}</Eyebrow>
          {mon.buildSpreadInvalid && <StatusPill tone="warn">Over budget · using zero investment</StatusPill>}
          {mon.fromBuild && item === source && <StatusPill tone="good">From your Build{mon.set?.item ? `: ${mon.set.item}` : ''}</StatusPill>}
        </span>
        <span className={cn('text-xs tabular-nums', used > rules.total ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground')}>{used} / {rules.total} {rules.units}</span>
      </div>
      <CalcItem label={title} gen={rules.gen} value={item}
        onChange={value => onChange({ ...state, itemTest: value === source ? undefined : { source, value } })} />
      {item !== source && mon.set && <button type="button" className="min-h-10 text-xs font-medium text-primary underline"
        onClick={() => onChange({ ...state, itemTest: undefined })}>Use {mon.fromBuild ? 'Build' : 'pasted'} item{source ? ' · ' + source : ''}</button>}
      <div className="grid grid-cols-6 gap-1">
        {STATS.map(({ key, label }) => (
          <label key={key} className="flex flex-col items-center gap-0.5 text-xs">
            <span className="text-muted-foreground">{label}</span>
            <input
              type="number" min={0} max={rules.perStat} step={rules.step} inputMode="numeric"
              aria-label={`${label} ${rules.statName}`}
              value={state.invest[key] ?? 0}
              onChange={e => setInvest(key, Number(e.target.value))}
              className="h-11 md:h-8 w-full min-w-0 rounded-md border border-input bg-background px-0.5 text-center text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <span className="text-base font-bold tabular-nums">{finalStat(rules, mon, state, key)}</span>
          </label>
        ))}
      </div>
      {error && <p className="text-xs text-red-700 dark:text-red-400">{error}</p>}
      <div className={cn('grid grid-cols-1 gap-2', rules.tera ? 'sm:grid-cols-2' : 'sm:grid-cols-3')}>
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
        {rules.tera && (
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">Terastallized
            <select className={selectClass} value={state.tera ?? ''} onChange={e => onChange({ ...state, tera: e.target.value || undefined })}>
              <option value="">No</option>
              {[...new Set([mon.set?.teraType ?? '', ...TERA_TYPES])].filter(t => TERA_TYPES.includes(t)).map(t => (
                <option key={t} value={t}>{t}{t === mon.set?.teraType ? ' (its set)' : ''}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="flex flex-wrap gap-1">
        <Button type="button" size="sm" variant="outline" className="h-11 md:h-7 text-xs" onClick={() => onChange({ ...defaultSide({ ...mon, set: undefined }, 'attacker', rules), buildStats: buildStats(mon), itemTest: state.itemTest, ability: state.ability, tera: state.tera })}>Max offence</Button>
        <Button type="button" size="sm" variant="outline" className="h-11 md:h-7 text-xs" onClick={() => onChange({ ...state, invest: rules.spreads.physicalBulk, original: undefined, nature: 'Bold' })}>Max physical bulk</Button>
        <Button type="button" size="sm" variant="outline" className="h-11 md:h-7 text-xs" onClick={() => onChange({ ...state, invest: rules.spreads.specialBulk, original: undefined, nature: 'Calm' })}>Max special bulk</Button>
        {mon.set && <Button type="button" size="sm" variant="outline" className="h-11 md:h-7 text-xs" onClick={() => onChange(defaultSide(mon, role, rules))}>{mon.fromBuild ? 'Build set' : 'Pasted set'}</Button>}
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
  /** My matchup book: turns on "Pin to matchup". */
  threats?: ThreatBookState
}

/** View 4: damage calc through damageRange (src/lib/matchup-calc.ts), plus a quick sheet. */
export function PrepCalcTab({ mine, theirs, data, state, setState, threats }: Props) {
  const rules = usePrepRules()
  const all = [...mine, ...theirs].filter(m => m.stats)
  const find = (pickId?: string) => all.find(m => m.pickId === pickId)
  const teamOf = (mon: PrepMon) => (mine.includes(mon) ? mine : theirs)
  const sideOf = (mon: PrepMon): 'you' | 'them' => (mine.includes(mon) ? 'you' : 'them')

  const preferred = mine.find(m => m.stats && m.pickId === state.preferredPick && m.set)
    ?? mine.find(m => m.stats && m.fromBuild)
    ?? mine.find(m => m.stats && m.set)
    ?? mine.find(m => m.stats)
  const attacker = find(state.attacker?.pickId) ?? preferred ?? all[0]
  const defender = find(state.defender?.pickId) ?? (mine.includes(attacker) ? theirs.find(m => m.stats) : preferred) ?? all.find(m => m !== attacker) ?? attacker
  if (!attacker || !defender) return <p className="text-sm text-muted-foreground">Pick two teams with known Pokémon to use the calc.</p>

  const attackerState = currentSide(state.attacker, attacker, 'attacker', rules)
  const defenderState = currentSide(state.defender, defender, 'defender', rules)
  const buildMoves = attacker.fromBuild ? JSON.stringify([attacker.pickId, attacker.set?.moves]) : undefined
  const movesChanged = !!attacker.fromBuild && buildMoves !== state.buildMoves
  const moves = damagingMoves(attacker, data)
  const moveId = !movesChanged && state.moveId && moves.includes(state.moveId) ? state.moveId : moves[0]
  const move = moveId ? data.moves[moveId] : undefined

  const speedOf = (mon: PrepMon, s: CalcSideState) => finalStat(rules, mon, s, 'spe')
  const auto = autoWeather([
    { ability: attackerState.ability, speed: speedOf(attacker, attackerState) },
    { ability: defenderState.ability, speed: speedOf(defender, defenderState) },
  ], rules)
  const weather = state.weather === 'auto' ? auto : state.weather === 'none' ? undefined : state.weather
  const spread = rules.doubles && ((movesChanged ? undefined : state.spread) ?? move?.spread ?? false)
  const conditions = battleConditions(state.battle, attacker.pickId, sideOf(defender), rules)
  const ctx: Ctx = { conditions, rules, data, attacker, attackerState, attackerTeam: teamOf(attacker), defender, defenderState, defenderTeam: teamOf(defender) }
  const result = move ? runCalc(ctx, move, weather, spread) : null
  const commander = [attacker, defender].filter(m => rules.doubles && commanderBoosts(m.name, teamOf(m).map(t => t.name)))

  const pickMon = (role: 'attacker' | 'defender', pickId: string) => {
    const mon = find(pickId)
    if (mon) setState(s => ({
      ...s, [role]: defaultSide(mon, role, rules),
      ...(role === 'attacker' && { moveId: undefined, spread: undefined }),
    }))
  }
  const option = (m: PrepMon) => <option key={m.pickId} value={m.pickId}>{formatPokemonName(m.name)}</option>
  const monSelect = (role: 'attacker' | 'defender', value: string) => (
    <select aria-label={role === 'attacker' ? 'Attacker' : 'Defender'} className={cn(selectClass, 'w-full')} value={value} onChange={e => pickMon(role, e.target.value)}>
      <optgroup label="You">{mine.filter(m => m.stats).map(option)}</optgroup>
      <optgroup label="Them">{theirs.filter(m => m.stats).map(option)}</optgroup>
    </select>
  )

  // Pins belong to one of mine against one of theirs, whichever of them attacks.
  const pinKey = sideOf(attacker) === sideOf(defender) ? null
    : mine.includes(attacker) ? pairKey(attacker.pickId, defender.pickId) : pairKey(defender.pickId, attacker.pickId)
  const hits = move?.multihit
  const line = result && move ? pinLine(attacker.name, move.name, defender.name, result, hits) : ''
  const pin = threats && pinKey && line ? pinState(threats.book, pinKey, line) : null

  const hpLeftMin = result ? Math.max(0, 100 - result.maxPercent) : 100
  const hpLeftMax = result ? Math.max(0, 100 - result.minPercent) : 100
  const sheetIds = sheetMoves(attacker, data)
  const targets = (mine.includes(attacker) ? theirs : mine).filter(m => m.stats)

  return (
    <div className="space-y-4">
      <HQCard className="space-y-3">
        <SectionHeader icon={Calculator} as="h3" title="Damage calc" hint={`${rules.hints.summary}. Pick an attacker and a defender.`} />
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-1.5 sm:gap-3">
            <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
              Attacker
              {monSelect('attacker', attacker.pickId)}
            </label>
            <Button
              type="button" variant="outline" size="icon" className="mx-auto h-11 w-11 md:h-9 md:w-9" aria-label="Swap attacker and defender"
              onClick={() => setState(s => ({ ...s, attacker: { ...defenderState, boost: 0 }, defender: { ...attackerState, boost: 0 }, moveId: undefined, spread: undefined }))}
            >
              <ArrowLeftRight className="h-4 w-4" />
            </Button>
            <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
              Defender
              {monSelect('defender', defender.pickId)}
            </label>
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-1 sm:flex sm:flex-wrap sm:items-end sm:gap-3">
            <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">Move
              <select className={cn(selectClass, 'w-full sm:w-56')} value={moveId ?? ''} onChange={e => setState(s => ({ ...s, buildMoves, moveId: e.target.value, spread: undefined }))}>
                {moves.map(id => <option key={id} value={id}>{data.moves[id].name}</option>)}
              </select>
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">Weather
              <select className={cn(selectClass, 'w-full sm:w-auto')} value={state.weather} onChange={e => setState(s => ({ ...s, weather: e.target.value as CalcState['weather'] }))}>
                <option value="auto">Auto{auto ? ` (${auto})` : ' (none)'}</option>
                <option value="none">None</option>
                {(['Sun', 'Rain', 'Sand', rules.snow] as const).map(w => <option key={w}>{w}</option>)}
              </select>
            </label>
            {rules.doubles && (
              <label className="col-span-2 flex min-h-11 md:min-h-8 items-center gap-2 text-sm">
                <input type="checkbox" checked={spread} onChange={e => setState(s => ({ ...s, buildMoves, moveId, spread: e.target.checked }))} />
                Spread in doubles (×0.75)
              </label>
            )}
          </div>
          <CalcConditions value={conditions} gen={rules.gen} doubles={rules.doubles}
            onChange={next => setState(s => ({ ...s, battle: updateBattle(s.battle, attacker.pickId, sideOf(defender), next) }))} />
          {!move && <p className="text-sm text-muted-foreground">No damaging moves available for {formatPokemonName(attacker.name)}.</p>}
          {move && move.basePower === 0 && <p className="text-sm text-amber-700 dark:text-amber-400">{move.name} has no fixed power, so the calc cannot price it.</p>}
          {result && move && move.basePower > 0 && (
            <div data-calc-result className="rounded-lg border bg-muted/50 p-3 sm:p-4 space-y-2" aria-live="polite" aria-atomic="true">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                <span className="text-2xl sm:text-3xl font-bold tabular-nums">{result.minPercent}% – {result.maxPercent}%</span>
                <span className="text-sm text-muted-foreground tabular-nums">{result.min}–{result.max} of {result.defenderHp} HP</span>
                <span className="text-sm font-semibold">{koText(result.min, result.max, result.defenderHp)}</span>
              </div>
              <div className="relative h-3 w-full rounded-full bg-red-200 dark:bg-red-950 overflow-hidden" role="img" aria-label={`${hpLeftMin.toFixed(1)}% to ${hpLeftMax.toFixed(1)}% HP left`}>
                <div className="absolute inset-y-0 left-0 bg-amber-400" style={{ width: `${hpLeftMax}%` }} />
                <div className="absolute inset-y-0 left-0 bg-green-500" style={{ width: `${hpLeftMin}%` }} />
              </div>
              {hits && <p className="text-xs text-muted-foreground">Per hit. {move.name} lands {hitsText(hits)}.</p>}
            </div>
          )}
          {result && move && move.basePower > 0 && threats && pinKey && pin && (
            <div data-pin-calc className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="outline" className="h-11 md:h-8" disabled={pin !== 'open'} onClick={() => threats.pin(pinKey, line)}>
                <Pin className="mr-1 h-4 w-4" aria-hidden />Pin to matchup
              </Button>
              <span role="status" className="min-w-0 break-words text-xs text-muted-foreground">
                {pin === 'pinned' ? 'Pinned. See it in the Threat matrix and on the Build card.' : pin === 'full' ? 'No room for more pins here. Remove one in the Threat matrix.' : ''}
              </span>
            </div>
          )}
          {move && (
            <p className="text-sm flex flex-wrap items-center gap-2">
              <MoveChip name={move.name} type={result?.effectiveType ?? move.type} />
              <span className="text-muted-foreground">{result?.effectiveType ?? move.type} · {move.category} · {move.basePower || '—'} BP · {move.shortDesc}</span>
            </p>
          )}
          {(commander.length > 0 || (state.weather === 'auto' && auto)) && (
            <p className="flex flex-wrap gap-2 text-xs">
              {commander.map(m => <StatusPill key={m.pickId} tone="warn">Commander +2 applied: {formatPokemonName(m.name)}</StatusPill>)}
              {state.weather === 'auto' && auto && <StatusPill tone="neutral">{auto}: auto</StatusPill>}
            </p>
          )}

          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-2 items-start">
            <div className="min-w-0 space-y-2">
              <div className="flex items-center gap-2"><MonLabel mon={attacker} size="w-10 h-10" className="text-base font-semibold flex-1" /><SideTag side={sideOf(attacker)} /></div>
              <SideEditor title="Attacker" role="attacker" mon={attacker} state={attackerState} onChange={s => setState(p => ({ ...p, attacker: s }))} />
            </div>
            <div className="min-w-0 space-y-2">
              <div className="flex items-center gap-2"><MonLabel mon={defender} size="w-10 h-10" className="text-base font-semibold flex-1" /><SideTag side={sideOf(defender)} /></div>
              <SideEditor title="Defender" role="defender" mon={defender} state={defenderState} onChange={s => setState(p => ({ ...p, defender: s }))} />
            </div>
          </div>

      </HQCard>

      <HQCard className="space-y-3">
        <SectionHeader
          icon={Table2}
          as="h3"
          title={`Quick sheet: ${formatPokemonName(attacker.name)} into ${sideOf(attacker) === 'you' ? 'their' : 'your'} team`}
          hint={`${attacker.fromBuild ? 'Build moves.' : attacker.set ? 'Pasted moves.' : 'Strongest move of each of its types.'} Targets use their set or max bulk (${rules.hints.bulk}).`}
        />
        <div tabIndex={0} role="region" aria-label="Quick sheet" className="relative min-w-0 max-w-full overflow-x-auto">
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
                const tState = t.pickId === defender.pickId ? defenderState : defaultSide(t, 'defender', rules)
                return (
                  <tr key={t.pickId} className="border-b last:border-b-0">
                    <th scope="row" className="sticky left-0 z-10 bg-card px-3 py-1.5 text-left font-medium"><MonLabel mon={t} size="w-7 h-7" /></th>
                    {sheetIds.map(id => {
                      const m = data.moves[id]
                      const w = state.weather === 'auto'
                        ? autoWeather([{ ability: attackerState.ability, speed: speedOf(attacker, attackerState) }, { ability: tState.ability, speed: speedOf(t, tState) }], rules)
                        : weather
                      const r = m.basePower > 0 ? runCalc({ ...ctx, defender: t, defenderState: tState, conditions: battleConditions(state.battle, attacker.pickId, sideOf(t), rules) }, m, w, rules.doubles && m.spread) : null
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

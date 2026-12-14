/**
 * Matchup Prep team builder (the Build tab): which of my drafted Pokemon I bring to one
 * matchup and the set each one runs. Pure, no React. Stored in localStorage only
 * (`<store>:build:<myTeam>:<opponent>`), never in the database.
 *
 * Paste conversion (Champions, level 50):
 * - Import: an EVs: line whose values are all 0-32 and sum to 66 or less is read as Stat Points
 *   (Champions-style paste, same convention as the "Import sets" block). Anything else is
 *   Showdown EVs: SP = min(32, floor((EV + 4) / 8)), so 252 -> 32, 4 -> 1, 0 -> 0. A spread that
 *   comes to more than 66 SP is imported as is and flagged "over 66 SP" (validateSet), never trimmed.
 * - Export: EV = 0 for 0 SP, 252 for 32 SP, else SP x 8 - 4. Every SP 0-32 and every
 *   Showdown 252 / 4 spread round-trips exactly through export + import.
 *   Known limit: a paste whose EVs are all 32 or less and total 66 or less (e.g. "4 Atk" alone)
 *   is read as Stat Points; real spreads always have a stat above 32.
 */
import { Generations } from '@smogon/calc'
import type { StatKey } from '@/lib/matchup-calc'
import type { PokemonSet } from '@/lib/pokepaste-parser'
import { parsePokePaste, toPokePaste } from '@/lib/pokepaste-parser'
import { CHAMPIONS, NATURE_NAMES, spreadError, type StatPoints } from './champions-stats'
import { toId } from './ids'
import type { PrepData, PrepMon } from './types'

export const MAX_CHOSEN = 6
export const MAX_BRING = 4
export const STAT_KEYS: StatKey[] = ['hp', 'atk', 'def', 'spa', 'spd', 'spe']
export const STAT_LABEL: Record<StatKey, string> = { hp: 'HP', atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe' }

export interface BuildSet {
  item: string
  /** Display name ("Intimidate"); empty = not chosen. */
  ability: string
  /** One of NATURE_NAMES; undefined = not chosen (neutral). */
  nature?: string
  sp: StatPoints
  /** Showdown move ids ("fakeout"), at most 4. */
  moves: string[]
}

/** Stored shape, versioned. Sets are keyed by pick id. */
export interface BuildState {
  v: 1
  /** Pick ids in bring order, at most 6. */
  chosen: string[]
  /** Pick ids of the likely bring 4, a subset of chosen. */
  bring4: string[]
  sets: Record<string, BuildSet>
}

export const EMPTY_BUILD: BuildState = { v: 1, chosen: [], bring4: [], sets: {} }

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

/** Showdown EVs -> Stat Points: floor((EV + 4) / 8), 0-32. 252 -> 32, 4 -> 1. */
export const evToSp = (ev: number): number => Math.max(0, Math.min(CHAMPIONS.spPerStat, Math.floor((Math.max(0, ev) + 4) / 8)))
/** Stat Points -> Showdown EVs: 0 -> 0, 32 -> 252, else SP x 8 - 4. evToSp(spToEv(n)) === n for 0-32. */
export const spToEv = (sp: number): number => (sp <= 0 ? 0 : sp >= CHAMPIONS.spPerStat ? 252 : sp * 8 - 4)

/** Any stored value -> a valid BuildState; corrupt, old or foreign data falls back to empty. */
export function readBuild(raw: unknown): BuildState {
  if (!raw || typeof raw !== 'object') return EMPTY_BUILD
  const r = raw as Record<string, unknown>
  if (r.v !== 1) return EMPTY_BUILD
  const chosen = [...new Set(strings(r.chosen))].slice(0, MAX_CHOSEN)
  const bring4 = [...new Set(strings(r.bring4))].filter(id => chosen.includes(id)).slice(0, MAX_BRING)
  const sets: Record<string, BuildSet> = {}
  if (r.sets && typeof r.sets === 'object') {
    for (const [id, s] of Object.entries(r.sets as Record<string, unknown>)) {
      if (!s || typeof s !== 'object') continue
      const o = s as Record<string, unknown>
      // Each stat clamped to a whole 0-32; a total over 66 is kept (validateSet flags it, the tabs ignore it).
      const sp: StatPoints = {}
      if (o.sp && typeof o.sp === 'object') {
        for (const k of STAT_KEYS) {
          const v = (o.sp as Record<string, unknown>)[k]
          if (typeof v === 'number' && Number.isFinite(v)) sp[k] = Math.max(0, Math.min(CHAMPIONS.spPerStat, Math.floor(v)))
        }
      }
      sets[id] = {
        item: typeof o.item === 'string' ? o.item.slice(0, 60) : '',
        ability: typeof o.ability === 'string' ? o.ability.slice(0, 60) : '',
        nature: typeof o.nature === 'string' && NATURE_NAMES.includes(o.nature) ? o.nature : undefined,
        sp,
        moves: [...new Set(strings(o.moves))].slice(0, MAX_BRING),
      }
    }
  }
  return { v: 1, chosen, bring4, sets }
}

/** A blank set: first ability, neutral nature, no SP or moves. */
export const defaultBuildSet = (mon: Pick<PrepMon, 'abilities'>): BuildSet =>
  ({ item: '', ability: mon.abilities[0] ?? '', nature: 'Serious', sp: {}, moves: [] })

/** Drop chosen / starred / set entries whose pick is no longer on my roster (traded, dropped, other draft). Same object when nothing changed. */
export function reconcileBuild(state: BuildState, rosterIds: string[]): BuildState {
  const on = new Set(rosterIds)
  const stale = (id: string) => !on.has(id)
  if (!state.chosen.some(stale) && !state.bring4.some(stale) && !Object.keys(state.sets).some(stale)) return state
  return {
    v: 1,
    chosen: state.chosen.filter(id => on.has(id)),
    bring4: state.bring4.filter(id => on.has(id)),
    sets: Object.fromEntries(Object.entries(state.sets).filter(([id]) => on.has(id))),
  }
}

/** The tabs may use a Build set only when its spread is legal (never feed an over-66 spread to Calc or Speed). */
export const usableSet = (set: BuildSet | undefined): set is BuildSet => !!set && !spreadError(set.sp)

/** Choose or drop a Pokemon. A 7th is refused with a message; dropping one also drops its star. */
export function toggleChosen(state: BuildState, pickId: string): { state: BuildState; error?: string } {
  if (state.chosen.includes(pickId)) {
    return { state: { ...state, chosen: state.chosen.filter(id => id !== pickId), bring4: state.bring4.filter(id => id !== pickId) } }
  }
  if (state.chosen.length >= MAX_CHOSEN) return { state, error: `You can bring ${MAX_CHOSEN}. Remove one first.` }
  return { state: { ...state, chosen: [...state.chosen, pickId] } }
}

/** Star or unstar a chosen Pokemon as a likely bring; a 5th is refused. */
export function toggleBring4(state: BuildState, pickId: string): { state: BuildState; error?: string } {
  if (state.bring4.includes(pickId)) return { state: { ...state, bring4: state.bring4.filter(id => id !== pickId) } }
  if (!state.chosen.includes(pickId)) return { state, error: 'Choose it first.' }
  if (state.bring4.length >= MAX_BRING) return { state, error: `Only ${MAX_BRING} can be your likely bring. Unstar one first.` }
  return { state: { ...state, bring4: [...state.bring4, pickId] } }
}

const spTotal = (sp: StatPoints) => Object.values(sp).reduce((n, v) => n + (v ?? 0), 0)

/** Every hard problem with a set, as user-facing lines; empty = legal. Under 66 SP is fine; only over is an error. */
export function validateSet(set: BuildSet, mon: Pick<PrepMon, 'name' | 'abilities'>, data: PrepData | null): string[] {
  const out: string[] = []
  const spErr = spreadError(set.sp)
  if (spErr) out.push(spTotal(set.sp) > CHAMPIONS.spTotal ? `Over 66 SP: ${spErr}` : spErr)
  if (set.ability && mon.abilities.length && !mon.abilities.some(a => toId(a) === toId(set.ability))) {
    out.push(`${set.ability} is not one of its abilities (${mon.abilities.join(', ')})`)
  }
  if (set.moves.length > MAX_BRING) out.push(`${set.moves.length} moves; the most is ${MAX_BRING}`)
  const seen = new Set<string>()
  for (const id of set.moves) {
    if (seen.has(id)) out.push(`${data?.moves[id]?.name ?? id} is listed twice`)
    seen.add(id)
    if (data && !data.moves[id]) out.push(`Unknown move ${id}`)
  }
  return out
}

/** Soft checks: a known move missing from our movepool data. The data may be incomplete, so it is not an error. */
export function setWarnings(set: BuildSet, mon: Pick<PrepMon, 'name'>, data: PrepData | null): string[] {
  const pool = data?.learnsets[mon.name]?.moves
  if (!data || !pool) return []
  return set.moves.filter(id => data.moves[id] && !pool.includes(id))
    .map(id => `${data.moves[id].name} isn't in its known movepool; check it's legal`)
}

/** EVs: line -> Stat Points, with a note when the line was read as Showdown EVs or comes to more than 66 SP. */
export function evsToSp(evs: Record<string, number>): { sp: StatPoints; note?: string } {
  const entries = STAT_KEYS.map(k => [k, Math.max(0, Math.floor(evs[k] ?? 0))] as const).filter(([, v]) => v > 0)
  const isSp = entries.every(([, v]) => v <= CHAMPIONS.spPerStat) && entries.reduce((n, [, v]) => n + v, 0) <= CHAMPIONS.spTotal
  if (isSp) return { sp: Object.fromEntries(entries) }
  const sp: StatPoints = Object.fromEntries(entries.map(([k, v]) => [k, evToSp(v)]))
  const total = spTotal(sp)
  if (total <= CHAMPIONS.spTotal) return { sp, note: 'EVs converted to Stat Points ((EV + 4) / 8)' }
  return { sp, note: `EVs converted to Stat Points ((EV + 4) / 8): ${total} SP, over 66, fix it before the calc uses it` }
}

/** Roster Pokemon a pasted species name refers to: same id, else one id starting with the other. */
export function matchMon<M extends Pick<PrepMon, 'name'>>(species: string, mons: M[]): M | undefined {
  const id = toId(species)
  return mons.find(m => toId(m.name) === id) ?? mons.find(m => toId(m.name).startsWith(id) || id.startsWith(toId(m.name)))
}

export interface ImportResult {
  state: BuildState
  imported: { pickId: string; name: string; note?: string }[]
  skipped: { name: string; reason: string }[]
}

/** Read a whole Showdown / PokePaste team into the build: matched sets replace those Pokemon's sets and become the chosen 6. */
export function importTeamPaste(text: string, mons: PrepMon[], state: BuildState): ImportResult {
  const imported: ImportResult['imported'] = []
  const skipped: ImportResult['skipped'] = []
  const sets = { ...state.sets }
  for (const p of parsePokePaste(text)) {
    const mon = matchMon(p.name, mons)
    if (!mon) { skipped.push({ name: p.name, reason: 'not on your roster' }); continue }
    if (imported.some(i => i.pickId === mon.pickId)) { skipped.push({ name: p.name, reason: 'already in this paste' }); continue }
    if (imported.length >= MAX_CHOSEN) { skipped.push({ name: p.name, reason: `only ${MAX_CHOSEN} can be brought` }); continue }
    const { sp, note } = evsToSp(p.evs)
    sets[mon.pickId] = {
      item: p.item ?? '',
      ability: p.ability ?? mon.abilities[0] ?? '',
      nature: p.nature ?? 'Serious',
      sp,
      moves: [...new Set(p.moves.map(toId))].slice(0, MAX_BRING),
    }
    imported.push({ pickId: mon.pickId, name: mon.name, note })
  }
  if (!imported.length) return { state, imported, skipped }
  const chosen = imported.map(i => i.pickId)
  return { state: { v: 1, chosen, bring4: state.bring4.filter(id => chosen.includes(id)), sets }, imported, skipped }
}

/** "charizard-mega-y" -> "Charizard-Mega-Y": Showdown spelling that re-imports to the same Pokemon. */
export const showdownName = (name: string) => name.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('-')

/** The build set as a PokemonSet for the other tabs. evs holds Stat Points, the prep convention. */
export function buildToPokemonSet(mon: Pick<PrepMon, 'name'>, set: BuildSet, data: PrepData | null): PokemonSet {
  return {
    name: showdownName(mon.name),
    item: set.item || undefined,
    ability: set.ability || undefined,
    nature: set.nature ?? 'Serious',
    evs: Object.fromEntries(Object.entries(set.sp).filter(([, v]) => (v ?? 0) > 0)) as Record<string, number>,
    ivs: {},
    moves: set.moves.map(id => data?.moves[id]?.name ?? id),
    level: CHAMPIONS.level,
  }
}

/** Showdown text for the chosen team, in bring order. Level 50, EVs from spToEv (lossless). */
export function exportTeamPaste(state: BuildState, mons: PrepMon[], data: PrepData | null): string {
  return state.chosen.flatMap(id => {
    const mon = mons.find(m => m.pickId === id)
    if (!mon) return []
    const set = buildToPokemonSet(mon, state.sets[id] ?? defaultBuildSet(mon), data)
    const evs = Object.fromEntries(Object.entries(set.evs).map(([k, v]) => [k, spToEv(v)]))
    return [toPokePaste({ ...set, evs })]
  }).join('\n\n')
}

/** "Adamant (+Atk, -SpA)" or "Serious (neutral)". */
export function natureLabel(name: string): string {
  const n = Generations.get(9).natures.get(toId(name) as never)
  if (!n || n.plus === n.minus || !n.plus || !n.minus) return `${name} (neutral)`
  return `${name} (+${STAT_LABEL[n.plus as StatKey]}, -${STAT_LABEL[n.minus as StatKey]})`
}

/** Every held item @smogon/calc knows (Gen 9), for the item box's suggestions. */
export const ITEM_NAMES: string[] = [...Generations.get(9).items].map(i => i.name).sort()

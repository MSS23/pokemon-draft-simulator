/**
 * Matchup Prep team builder (the Build tab): which of my drafted Pokemon I bring to one
 * matchup and the set each one runs. Pure, no React. Stored in localStorage only
 * (`<store>:build:<myTeam>:<opponent>`), never in the database.
 *
 * Spreads are in the format's unit (PrepRules: Stat Points or EVs). EV formats read and
 * write the EVs: line as it is. Paste conversion for Champions (level 50):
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
import { expandHiddenPower } from './flags'
import { STAT_RULES, type Investment, type PrepRules, type StatSystem } from './format-rules'
import { toId } from './ids'
import { convertInvestment, equivalentSpread, evToSp, investedTotal, NATURE_NAMES, spreadError, TERA_TYPES, toEvs } from './stats'
import type { PrepData, PrepMon } from './types'

export const MAX_CHOSEN = 6
export const MAX_BRING = 4
export const STAT_KEYS: StatKey[] = ['hp', 'atk', 'def', 'spa', 'spd', 'spe']
export const STAT_LABEL: Record<StatKey, string> = { hp: 'HP', atk: 'Atk', def: 'Def', spa: 'SpA', spd: 'SpD', spe: 'Spe' }

/** A spread in the format's unit, plus the one it was converted from. */
export interface Spread {
  /** Stat Points or EVs, by the format's stat system. */
  invest: Investment
  /** Set only while `invest` is a conversion: the spread as entered. Clear it when `invest` is edited. */
  original?: { statSystem: StatSystem; invest: Investment }
}

export interface BuildSet extends Spread {
  item: string
  /** Display name ("Intimidate"); empty = not chosen. */
  ability: string
  /** One of NATURE_NAMES; undefined = not chosen (neutral). */
  nature?: string
  /** 'Fire'. Kept in storage under every format; shown and exported only in formats with Tera. */
  tera?: string
  /** Showdown move ids ("fakeout"), at most 4. */
  moves: string[]
}

/** Stored shape, versioned (v1 had no statSystem and kept Stat Points in `sp`). Sets are keyed by pick id. */
export interface BuildState {
  v: 2
  statSystem: StatSystem
  /** Pick ids in bring order, at most 6. */
  chosen: string[]
  /** Pick ids of the likely bring 4, a subset of chosen. */
  bring4: string[]
  sets: Record<string, BuildSet>
  /** Switch Rental Team code for this built team, normalised (parseRentalCode). Private like the rest of the Build. */
  rental?: string
}

/**
 * A Switch Rental Team code, leniently: letters and digits, 6 to 20 of them once spaces and
 * dashes are removed, upper-cased. The exact in-game format is unverified, so nothing stricter.
 */
export function parseRentalCode(input: string): { code: string } | { error: string } {
  const code = input.replace(/[\s-]/g, '').toUpperCase()
  if (!/^[A-Z0-9]{6,20}$/.test(code)) return { error: 'Use the letters and digits the game shows (6 to 20 of them).' }
  return { code }
}

/** "ABCD1234EF" -> "ABCD 1234 EF", for reading aloud and the team sheet. */
export const formatRentalCode = (code: string): string => code.match(/.{1,4}/g)?.join(' ') ?? code

export const emptyBuild = (rules: PrepRules): BuildState => ({ v: 2, statSystem: rules.statSystem, chosen: [], bring4: [], sets: {} })

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

const teraType = (v: unknown): string | undefined =>
  typeof v === 'string' ? TERA_TYPES.find(t => t.toLowerCase() === v.trim().toLowerCase()) : undefined

/** A stored or typed spread -> whole numbers from 0 to the cap of the system it was saved in; unknown keys dropped. */
function readInvestment(raw: unknown, from: StatSystem): Investment {
  const out: Investment = {}
  const cap = from === 'sp' ? 32 : 252
  if (raw && typeof raw === 'object') {
    for (const k of STAT_KEYS) {
      const v = (raw as Record<string, unknown>)[k]
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.max(0, Math.min(cap, Math.floor(v)))
    }
  }
  return out
}

/**
 * A stored spread under these rules. Always converted from the spread as entered, never from an
 * earlier conversion, so switching formats back and forth loses nothing. `sp` is the old key for Stat Points.
 */
export function readSpread(raw: { invest?: unknown; sp?: unknown; original?: unknown }, from: StatSystem, rules: PrepRules): Spread {
  const o = raw.original as Partial<NonNullable<Spread['original']>> | null | undefined
  const kept = (o?.statSystem === 'sp' || o?.statSystem === 'ev') && o.invest && typeof o.invest === 'object'
  const statSystem = kept ? o.statSystem! : from
  const invest = readInvestment(kept ? o.invest : raw.invest ?? raw.sp, statSystem)
  if (statSystem === rules.statSystem) return { invest }
  return { invest: convertInvestment(invest, statSystem, rules), original: { statSystem, invest } }
}

/** Any stored value -> a valid BuildState under these rules; corrupt or foreign data falls back to empty. */
export function readBuild(raw: unknown, rules: PrepRules): BuildState {
  if (!raw || typeof raw !== 'object') return emptyBuild(rules)
  const r = raw as Record<string, unknown>
  if (r.v !== 1 && r.v !== 2) return emptyBuild(rules)
  const from: StatSystem = r.v === 2 && r.statSystem === 'ev' ? 'ev' : 'sp'
  const chosen = [...new Set(strings(r.chosen))].slice(0, MAX_CHOSEN)
  const bring4 = [...new Set(strings(r.bring4))].filter(id => chosen.includes(id)).slice(0, MAX_BRING)
  const sets: Record<string, BuildSet> = {}
  if (r.sets && typeof r.sets === 'object') {
    for (const [id, s] of Object.entries(r.sets as Record<string, unknown>)) {
      if (!s || typeof s !== 'object') continue
      const o = s as Record<string, unknown>
      const tera = teraType(o.tera)
      sets[id] = {
        item: typeof o.item === 'string' ? o.item.slice(0, 60) : '',
        ability: typeof o.ability === 'string' ? o.ability.slice(0, 60) : '',
        nature: typeof o.nature === 'string' && NATURE_NAMES.includes(o.nature) ? o.nature : undefined,
        // A total over the cap is kept (validateSet flags it, the tabs ignore it).
        ...readSpread(o, from, rules),
        ...(tera && { tera }),
        moves: [...new Set(strings(o.moves))].slice(0, MAX_BRING),
      }
    }
  }
  const rental = typeof r.rental === 'string' ? parseRentalCode(r.rental) : undefined
  return { v: 2, statSystem: rules.statSystem, chosen, bring4, sets, ...(rental && 'code' in rental && { rental: rental.code }) }
}

/** A blank set: first ability, neutral nature, nothing invested, no moves. */
export const defaultBuildSet = (mon: Pick<PrepMon, 'abilities'>): BuildSet =>
  ({ item: '', ability: mon.abilities[0] ?? '', nature: 'Serious', invest: {}, moves: [] })

/** Drop chosen / starred / set entries whose pick is no longer on my roster (traded, dropped, other draft). Same object when nothing changed. */
export function reconcileBuild(state: BuildState, rosterIds: string[]): BuildState {
  const on = new Set(rosterIds)
  const stale = (id: string) => !on.has(id)
  if (!state.chosen.some(stale) && !state.bring4.some(stale) && !Object.keys(state.sets).some(stale)) return state
  return {
    ...state,
    chosen: state.chosen.filter(id => on.has(id)),
    bring4: state.bring4.filter(id => on.has(id)),
    sets: Object.fromEntries(Object.entries(state.sets).filter(([id]) => on.has(id))),
  }
}

/** The tabs may use a Build set only when its spread is legal (never feed an over-cap spread to Calc or Speed). */
export const usableSet = (set: BuildSet | undefined, rules: PrepRules): set is BuildSet => !!set && !spreadError(rules, set.invest)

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

/** Every hard problem with a set, as user-facing lines; empty = legal. Under the total is fine; only over is an error. */
export function validateSet(set: BuildSet, mon: Pick<PrepMon, 'name' | 'abilities'>, data: PrepData | null, rules: PrepRules): string[] {
  const out: string[] = []
  const spreadErr = spreadError(rules, set.invest)
  if (spreadErr) out.push(investedTotal(set.invest) > rules.total ? `Over ${rules.total} ${rules.units}: ${spreadErr}` : spreadErr)
  if (!rules.megas && MEGA_STONES.has(toId(set.item))) out.push(`${set.item} is a Mega Stone; this format has no Mega Evolution`)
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
  const learned = data?.learnsets[mon.name]?.moves
  if (!data || !learned) return []
  const pool = expandHiddenPower(learned, data)
  return set.moves.filter(id => data.moves[id] && !pool.includes(id))
    .map(id => `${data.moves[id].name} isn't in its known movepool; check it's legal`)
}

/** EVs: line -> the format's unit, with a note when numbers were converted, are over the cap, or IVs were dropped. */
export function pastedInvestment({ evs, ivs, statSystem }: Pick<PokemonSet, 'evs' | 'ivs' | 'statSystem'>, rules: PrepRules): { invest: Investment; note?: string; error?: string } {
  const entries = STAT_KEYS.map(k => [k, Math.max(0, Math.floor(evs[k] ?? 0))] as const).filter(([, v]) => v > 0)
  if (statSystem === 'sp') {
    const source = Object.fromEntries(entries)
    const invalid = spreadError(STAT_RULES.sp, source)
    if (invalid) return { invest: {}, error: invalid }
    if (rules.statSystem === 'sp') return { invest: source }
    const invest = equivalentSpread(source, 'sp')
    const error = spreadError(rules, invest)
    if (error) return { invest: {}, error: `SP conversion exceeds the EV limit (${error})` }
    return { invest, note: 'Stat Points converted to EVs using the level 50 equivalent' }
  }
  if (rules.statSystem === 'ev') {
    const invest: Investment = Object.fromEntries(entries.map(([k, v]) => [k, Math.min(rules.perStat, v)]))
    const total = investedTotal(invest)
    const notes = [
      total > rules.total && `${total} EVs, over ${rules.total}, fix it before the calc uses it`,
      Object.values(ivs).some(v => v < rules.iv) && `IVs are read as ${rules.iv}, so lowered IVs are not kept`,
    ].filter(Boolean)
    return { invest, ...(notes.length && { note: notes.join('; ') }) }
  }
  const isSp = entries.every(([, v]) => v <= rules.perStat) && entries.reduce((n, [, v]) => n + v, 0) <= rules.total
  if (isSp) return { invest: Object.fromEntries(entries) }
  const invest: Investment = Object.fromEntries(entries.map(([k, v]) => [k, evToSp(v)]))
  const total = investedTotal(invest)
  if (total <= rules.total) return { invest, note: 'EVs converted to Stat Points ((EV + 4) / 8)' }
  return { invest, note: `EVs converted to Stat Points ((EV + 4) / 8): ${total} SP, over ${rules.total}, fix it before the calc uses it` }
}

/** Roster Pokemon a pasted species name refers to: exact match, then a single unambiguous form. */
export function matchMon<M extends Pick<PrepMon, 'name'>>(species: string, mons: M[]): M | undefined {
  const id = toId(species)
  if (!id) return undefined
  const exact = mons.filter(m => toId(m.name) === id)
  if (exact.length) return exact.length === 1 ? exact[0] : undefined
  // Only allow a form boundary. Mew must never match Mewtwo.
  const baseOf = (base: string, form: string) => form.split(/[- ]/).some((_, i, parts) =>
    i > 0 && toId(parts.slice(0, i).join('')) === base)
  const forms = mons.filter(m => baseOf(id, m.name) || baseOf(toId(m.name), species))
  return forms.length === 1 ? forms[0] : undefined
}

export interface ImportResult {
  state: BuildState
  imported: { pickId: string; name: string; note?: string }[]
  skipped: { name: string; reason: string }[]
}

/** Read a whole Showdown / PokePaste team into the build: matched sets replace those Pokemon's sets and become the chosen 6. */
export function importTeamPaste(text: string, mons: PrepMon[], state: BuildState, rules: PrepRules): ImportResult {
  return importTeamSets(parsePokePaste(text), mons, state, rules)
}

export function importTeamSets(team: PokemonSet[], mons: PrepMon[], state: BuildState, rules: PrepRules): ImportResult & { matched: PokemonSet[] } {
  const matched: PokemonSet[] = []
  const imported: ImportResult['imported'] = []
  const skipped: ImportResult['skipped'] = []
  const sets = { ...state.sets }
  for (const p of team) {
    const mon = matchMon(p.name, mons)
    if (!mon) { skipped.push({ name: p.name, reason: 'not on your roster' }); continue }
    if (imported.some(i => i.pickId === mon.pickId)) { skipped.push({ name: p.name, reason: 'already in this paste' }); continue }
    if (imported.length >= MAX_CHOSEN) { skipped.push({ name: p.name, reason: `only ${MAX_CHOSEN} can be brought` }); continue }
    const { invest, note, error } = pastedInvestment(p, rules)
    if (error) { skipped.push({ name: p.name, reason: error }); continue }
    const tera = rules.tera ? teraType(p.teraType) : undefined
    sets[mon.pickId] = {
      item: p.item ?? '',
      ability: p.ability ?? mon.abilities[0] ?? '',
      nature: p.nature ?? 'Serious',
      invest,
      ...(tera && { tera }),
      moves: [...new Set(p.moves.map(toId))].slice(0, MAX_BRING),
    }
    matched.push(p)
    imported.push({ pickId: mon.pickId, name: mon.name, note })
  }
  if (!imported.length) return { state, imported, skipped, matched }
  const chosen = imported.map(i => i.pickId)
  return { state: { ...state, chosen, bring4: state.bring4.filter(id => chosen.includes(id)), sets }, imported, skipped, matched }
}

/** "charizard-mega-y" -> "Charizard-Mega-Y": Showdown spelling that re-imports to the same Pokemon. */
export const showdownName = (name: string) => name.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join('-')

/** The build set as a PokemonSet for the other tabs. evs holds the format's unit (Stat Points in Champions), the prep convention. */
export function buildToPokemonSet(mon: Pick<PrepMon, 'name'>, set: BuildSet, data: PrepData | null, rules: PrepRules): PokemonSet {
  return {
    name: showdownName(mon.name),
    item: set.item || undefined,
    ability: set.ability || undefined,
    nature: set.nature ?? 'Serious',
    ...(rules.tera && set.tera && { teraType: set.tera }),
    evs: Object.fromEntries(Object.entries(set.invest).filter(([, v]) => (v ?? 0) > 0)) as Record<string, number>,
    ivs: {},
    moves: set.moves.map(id => data?.moves[id]?.name ?? id),
    level: rules.level,
  }
}

/** Showdown text for the chosen team, in bring order, at the format's level with real EVs (no Level line at 100, Showdown's default). */
export function exportTeamPaste(
  state: BuildState, mons: PrepMon[], data: PrepData | null, rules: PrepRules, output: StatSystem = 'ev',
): string {
  return state.chosen.flatMap(id => {
    const mon = mons.find(m => m.pickId === id)
    if (!mon) return []
    const set = buildToPokemonSet(mon, state.sets[id] ?? defaultBuildSet(mon), data, rules)
    if (output === 'sp') {
      const spread = rules.statSystem === 'sp' ? set.evs : equivalentSpread(set.evs, 'ev')
      return [toPokePaste({ ...set, statSystem: 'sp', evs: spread as Record<string, number> })]
    }
    return [toPokePaste({ ...set, evs: toEvs(rules, set.evs) as Record<string, number> })]
  }).join('\n\n')
}

/** "Adamant (+Atk, -SpA)" or "Serious (neutral)". */
export function natureLabel(name: string): string {
  const n = Generations.get(9).natures.get(toId(name) as never)
  if (!n || n.plus === n.minus || !n.plus || !n.minus) return `${name} (neutral)`
  return `${name} (+${STAT_LABEL[n.plus as StatKey]}, -${STAT_LABEL[n.minus as StatKey]})`
}

const MEGA_STONES = new Set<string>(([6, 9] as const).flatMap(g => [...Generations.get(g).items].filter(i => i.megaStone).map(i => i.id)))

/** Held items @smogon/calc knows in the format's generation, for the item box's suggestions; Mega Stones only where Megas are allowed. */
export const itemNames = (rules: PrepRules): string[] =>
  [...Generations.get(rules.gen).items].filter(i => rules.megas || !MEGA_STONES.has(i.id)).map(i => i.name).sort()

/**
 * Threat matrix (pure): a starting rating for each of my Pokemon against each of theirs, and the
 * coach's private book of overrides, one-line notes and pinned damage calcs for one matchup.
 *
 * The starting rating is a hint, not a prediction:
 *   score = my best super-effective hit - their best super-effective hit
 *           (2 for STAB, 1 for a coverage move, 0 for none; the rules of superEffectiveVia)
 *           +1 when mine is faster, -1 when it is slower, if either side hits super-effectively
 *   1 or more = Favoured, 0 = Even, -1 or -2 = Risky, -3 or less = Threat
 * Built and pasted sets use their own moves, Speed and Choice Scarf. So does a scouted set put in
 * prep (its moves only once all four are known). Anyone else is taken at full neutral Speed.
 */
import { oneLine } from '@/lib/one-line'
import { formatPokemonName } from '@/utils/pokemon'
import type { PrepRules } from './format-rules'
import { toId } from './ids'
import { koText } from './ko'
import { MIN_HIT_BP, superEffectiveVia } from './matchup-doc'
import type { AppliedSet, AppliedSets } from './scouting-book'
import { battleSpeed } from './speed-tiers'
import { computeStat, natureMod } from './stats'
import type { PrepData, PrepMon } from './types'

/** What a coach can set. */
export const RATINGS = ['favoured', 'even', 'risky', 'noanswer'] as const
export type Rating = typeof RATINGS[number]
/** What the heuristic can say. */
export type AutoRating = 'favoured' | 'even' | 'risky' | 'threat'

export const RATING_LABEL: Record<Rating | AutoRating, string> = {
  favoured: 'Favoured', even: 'Even', risky: 'Risky', threat: 'Threat', noanswer: 'No answer',
}

/** A roster is at most 15, so 240 pairs is every cell with room for trades. */
export const THREAT_LIMITS = { pairs: 240, note: 140, line: 160, pinsPerPair: 6, pins: 60 } as const

export interface ThreatPair {
  /** Absent = the automatic rating. */
  rating?: Rating
  note: string
  /** Damage-calc lines exactly as shown when pinned, oldest first. */
  pins: string[]
}
export interface ThreatBook { v: 1; pairs: Record<string, ThreatPair> }

export const EMPTY_PAIR: ThreatPair = { note: '', pins: [] }
export const EMPTY_THREATS: ThreatBook = { v: 1, pairs: {} }

/** Pick ids are UUIDs, so "|" never occurs in one. */
export const pairKey = (minePick: string, theirPick: string): string => `${minePick}|${theirPick}`
export const PAIR_KEY = /^[\w-]{1,80}\|[\w-]{1,80}$/

export const threatsKey = (storeKey: string | null, myTeamId?: string, opponentId?: string): string | null =>
  storeKey && myTeamId && opponentId ? `${storeKey}:threats:${myTeamId}:${opponentId}` : null

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Anything read back from storage (old, corrupt, hand-edited) -> a valid, bounded book. */
export function readThreatBook(raw: unknown): ThreatBook {
  if (!isObj(raw) || !isObj(raw.pairs)) return EMPTY_THREATS
  const pairs: Record<string, ThreatPair> = {}
  let count = 0
  let pinCount = 0
  for (const [key, v] of Object.entries(raw.pairs)) {
    if (count >= THREAT_LIMITS.pairs) break
    if (!PAIR_KEY.test(key) || !isObj(v)) continue
    const rating = RATINGS.find(r => r === v.rating)
    const note = oneLine(v.note, THREAT_LIMITS.note)
    const pins = [...new Set((Array.isArray(v.pins) ? v.pins : []).map(p => oneLine(p, THREAT_LIMITS.line).trim()).filter(Boolean))]
      .slice(0, Math.min(THREAT_LIMITS.pinsPerPair, THREAT_LIMITS.pins - pinCount))
    if (!rating && !note && !pins.length) continue
    pairs[key] = { ...(rating && { rating }), note, pins }
    count += 1
    pinCount += pins.length
  }
  return { v: 1, pairs }
}

export function patchPair(book: ThreatBook, key: string, patch: Partial<ThreatPair>): ThreatBook {
  return readThreatBook({ v: 1, pairs: { ...book.pairs, [key]: { ...(book.pairs[key] ?? EMPTY_PAIR), ...patch } } })
}

/** Auto -> Favoured -> Even -> Risky -> No answer -> Auto. */
export const nextRating = (rating: Rating | undefined): Rating | undefined =>
  rating === undefined ? RATINGS[0] : RATINGS[RATINGS.indexOf(rating) + 1]

export type PinState = 'pinned' | 'full' | 'open'

export function pinState(book: ThreatBook, key: string, line: string): PinState {
  const pins = book.pairs[key]?.pins ?? []
  if (pins.includes(line)) return 'pinned'
  const total = Object.values(book.pairs).reduce((n, p) => n + p.pins.length, 0)
  return pins.length >= THREAT_LIMITS.pinsPerPair || total >= THREAT_LIMITS.pins ? 'full' : 'open'
}

/** One more pinned line; unchanged when it is already there or there is no room. */
export const addPin = (book: ThreatBook, key: string, line: string): ThreatBook =>
  pinState(book, key, line) === 'open' ? patchPair(book, key, { pins: [...(book.pairs[key]?.pins ?? []), line] }) : book

export const removePin = (book: ThreatBook, key: string, line: string): ThreatBook =>
  patchPair(book, key, { pins: (book.pairs[key]?.pins ?? []).filter(p => p !== line) })

/** Every line pinned to one of my Pokemon, across all opponents. */
export const pinsFor = (book: ThreatBook, minePick: string): string[] =>
  Object.entries(book.pairs).filter(([key]) => key.startsWith(`${minePick}|`)).flatMap(([, p]) => p.pins)

/** "3–5 hits", "2 hits" */
export const hitsText = ([min, max]: [number, number]): string => `${min === max ? min : `${min}–${max}`} hits`

/**
 * "Incineroar Flare Blitz vs Rillaboom: 91.3%–108.7% (Possible OHKO)". The calc prices one hit, so a
 * multi-hit move reads "24.0%–28.1% per hit, 2–5 hits" with no KO text: one hit's KO chance is not the move's.
 */
export function pinLine(
  attacker: string, move: string, defender: string,
  r: { minPercent: number; maxPercent: number; min: number; max: number; defenderHp: number },
  multihit?: [number, number],
): string {
  const damage = multihit
    ? `${r.minPercent.toFixed(1)}%–${r.maxPercent.toFixed(1)}% per hit, ${hitsText(multihit)}`
    : `${r.minPercent}%–${r.maxPercent}% (${koText(r.min, r.max, r.defenderHp)})`
  return oneLine(
    `${formatPokemonName(attacker)} ${move} vs ${formatPokemonName(defender)}: ${damage}`,
    THREAT_LIMITS.line,
  )
}

/** Battle Speed from the set, else full investment with a neutral nature. */
function speedOf(mon: PrepMon, scouted: AppliedSet | undefined, rules: PrepRules): number | null {
  if (!mon.stats) return null
  const stat = mon.set
    ? computeStat(rules, 'spe', mon.stats.spe, mon.set.evs.spe ?? 0, natureMod(mon.set.nature, 'spe'))
    : computeStat(rules, 'spe', mon.stats.spe, rules.perStat)
  const scarf = toId(mon.set?.item ?? scouted?.item ?? '') === 'choicescarf'
  return battleSpeed(stat, { mods: scarf ? [1.5] : [] }, rules.gen)
}

const withScouted = (mon: PrepMon, scouted: AppliedSet | undefined): PrepMon => mon.set || !scouted ? mon : {
  ...mon,
  ...(scouted.ability && { abilities: [scouted.ability] }),
  // Fewer than four known moves would hide the ones not seen yet.
  ...(scouted.moves.length === 4 && { set: { name: mon.name, moves: scouted.moves, evs: {}, ivs: {} } }),
}

export interface AutoThreat { rating: AutoRating; reason: string }

/** The starting rating of my Pokemon into theirs, with a plain-words reason. */
export function autoThreat(mine: PrepMon, theirs: PrepMon, data: PrepData | null, rules: PrepRules, scouted: AppliedSets = {}): AutoThreat {
  const seen = scouted[theirs.pickId]
  const foe = withScouted(theirs, seen)
  const iHit = superEffectiveVia(mine, foe, data, MIN_HIT_BP)[0]
  const itHits = superEffectiveVia(foe, mine, data, MIN_HIT_BP)[0]
  const value = (hit: typeof iHit) => (!hit ? 0 : hit.stab ? 2 : 1)
  const [a, b] = [speedOf(mine, undefined, rules), speedOf(theirs, seen, rules)]
  const order = a === null || b === null ? 0 : Math.sign(a - b)
  const score = value(iHit) - value(itHits) + (iHit || itHits ? order : 0)
  const reason = [
    iHit ? `You hit it with ${iHit.label}` : 'You have no super-effective hit',
    itHits ? `it hits you with ${itHits.label}` : 'it has none on you',
    order > 0 ? 'you are faster' : order < 0 ? 'it is faster' : a === null || b === null ? 'Speed unknown' : 'Speed tie',
  ].join('; ')
  return { rating: score >= 1 ? 'favoured' : score === 0 ? 'even' : score >= -2 ? 'risky' : 'threat', reason: `${reason}.` }
}

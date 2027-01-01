/**
 * Showdown replay URL parsing and battle-log KO attribution.
 *
 * Pure: no network, no React. The server route (/api/replay/parse) validates
 * the URL with parseReplayUrl before it fetches anything, then hands the log
 * to parseShowdownLog. Protocol reference: smogon/pokemon-showdown
 * sim/SIM-PROTOCOL.md. Rules follow docs/adr spec §1.4-1.6 (Porygon-style
 * direct / passive / none, every category a league setting).
 *
 * The parser never reads |showteam| (absent when a player rejects open team
 * sheets): identities come from |switch| / |drag| / |replace| DETAILS.
 */

export const PARSER_VERSION = 'showdown-2'
export const DEFAULT_REPLAY_HOSTS = ['replay.pokemonshowdown.com']

// ---------------------------------------------------------------------------
// URL
// ---------------------------------------------------------------------------

export type ReplayUrlResult =
  | { ok: true; id: string; host: string; isPrivate: boolean; replayUrl: string; jsonUrl: string }
  | { ok: false; error: string }

const REPLAY_ID = /^[a-z0-9]+(?:-[a-z0-9]+)?-\d{1,12}(?:-[a-z0-9]{1,64}pw)?$/

/** True for a plain DNS hostname a commissioner may allowlist (no IPs, ports or userinfo). */
export function isAllowlistableHost(host: string): boolean {
  const h = host.trim().toLowerCase()
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)) return false
  if (/^\d+(\.\d+)*$/.test(h)) return false // IPv4 literal
  return h.split('.').every(label => label.length > 0 && label.length <= 63 && !label.startsWith('-') && !label.endsWith('-'))
}

/**
 * Validates a pasted replay link before any request is made. Accepts
 * replay.pokemonshowdown.com/<id> with or without https://, a trailing slash,
 * .json / .log, query and hash, and private ids ending in <password>pw.
 * Other hosts only when listed in allowedHosts.
 */
export function parseReplayUrl(raw: string, allowedHosts: string[] = DEFAULT_REPLAY_HOSTS): ReplayUrlResult {
  const input = raw.trim()
  if (!input) return { ok: false, error: 'Paste a Showdown replay link.' }
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`)
  } catch {
    return { ok: false, error: 'That is not a valid link.' }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, error: 'That is not a valid link.' }
  if (url.username || url.password || url.port) return { ok: false, error: 'That is not a Showdown replay link.' }
  const host = url.hostname.toLowerCase()
  const allowed = allowedHosts.map(h => h.toLowerCase()).filter(isAllowlistableHost)
  if (!allowed.includes(host)) {
    if (host === 'play.pokemonshowdown.com') return { ok: false, error: 'That is a live battle link. Save the replay and paste the replay link instead.' }
    return { ok: false, error: `Replays from ${host || 'that site'} are not allowed in this league.` }
  }
  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length !== 1) return { ok: false, error: 'That is not a Showdown replay link.' }
  const id = decodeURIComponentSafe(segments[0]).toLowerCase().replace(/\.(json|log)$/, '')
  if (!REPLAY_ID.test(id)) return { ok: false, error: 'That is not a Showdown replay link.' }
  return {
    ok: true,
    id,
    host,
    isPrivate: /-[a-z0-9]+pw$/.test(id),
    replayUrl: `https://${host}/${id}`,
    jsonUrl: `https://${host}/${id}.json`,
  }
}

/** A stored replay link that is safe to show: a coach can save any text. Undefined for every other site. */
export function shownReplayUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const psim = /^https:\/\/([a-z0-9-]+\.psim\.us)\//i.exec(raw.trim())?.[1]
  const result = parseReplayUrl(raw, [...DEFAULT_REPLAY_HOSTS, ...(psim ? [psim] : [])])
  return result.ok ? result.replayUrl : undefined
}

function decodeURIComponentSafe(s: string): string {
  try { return decodeURIComponent(s) } catch { return '' }
}

export const PRIVATE_REPLAY_MESSAGE = 'This replay is private. Paste the full private link (it ends in pw).'

// ---------------------------------------------------------------------------
// Rules and result schema (spec §1.5 / §1.6)
// ---------------------------------------------------------------------------

export type KillType = 'direct' | 'passive' | 'none'
export type Side = 'p1' | 'p2'
export type FaintCause =
  | 'move' | 'future_sight' | 'hazard' | 'weather' | 'status' | 'leech_seed' | 'salt_cure'
  | 'curse' | 'trap' | 'recoil' | 'life_orb' | 'self_damage' | 'rocky_helmet' | 'contact_ability'
  | 'perish_song' | 'destiny_bond' | 'explosion_self' | 'friendly_fire' | 'forfeit' | 'unknown'

export interface KORules {
  hazard: KillType
  weather: KillType
  status: KillType
  affliction: KillType
  recoil: KillType
  selfDamage: KillType
  abilityItem: KillType
  perish: KillType
  destinyBond: KillType
  futureSight: KillType
  suicide: KillType
  friendlyFire: KillType
  selfTeam: KillType
  forfeit: KillType
}

export const DEFAULT_KO_RULES: KORules = {
  hazard: 'passive',
  weather: 'passive',
  status: 'passive',
  affliction: 'passive',
  recoil: 'passive',
  selfDamage: 'none',
  abilityItem: 'passive',
  perish: 'passive',
  destinyBond: 'passive',
  futureSight: 'direct',
  suicide: 'none',
  friendlyFire: 'none',
  selfTeam: 'none',
  forfeit: 'passive',
}

export const RULES_VERSION = (rules: KORules) =>
  Object.values(rules).map(v => v[0]).join('')

/** What a Pokemon showed in one game. Only facts from the battle log: nothing is guessed. */
export interface RevealedSet {
  /** Moves it used, in order, once each. */
  moves: string[]
  /** The item it brought (not one it was given by Trick, Thief...). */
  item?: string
  ability?: string
  tera?: string
}

export interface ParsedPokemon {
  /** Stable per-game id: side + in-battle name. */
  id: string
  species: string
  nickname?: string
  rosterEntryId?: string
  brought: boolean
  fainted: boolean
  revived: boolean
  directKOs: number
  passiveKOs: number
  /** Absent when it showed nothing. */
  revealed?: RevealedSet
}

export interface FaintEvent {
  turn: number
  victimSide: Side
  victim: string
  victimId: string
  killerSide?: Side
  killer?: string
  killerId?: string
  cause: FaintCause
  causeDetail?: string
  credit: KillType
  undoneByRevival?: boolean
  /** Set when a coach changed the credit by hand. */
  overridden?: boolean
}

export interface ParsedGame {
  source: 'showdown' | 'switch_manual' | 'switch_video_extract'
  replayId?: string
  replayUrl?: string
  youtube?: { videoId: string; startSeconds?: number; url: string }
  format: string
  gameType: 'singles' | 'doubles'
  teamSize: { p1: number; p2: number }
  bringCount?: number
  players: { p1: string; p2: string }
  result: Side | 'tie'
  forfeitedBy?: Side
  /** Pokemon still standing per side (the usual "X-Y" score). */
  score: { p1: number; p2: number }
  turns: number
  bestOf?: { game: number; of: number }
  teams: Record<Side, ParsedPokemon[]>
  events: FaintEvent[]
  teraUsed: { side: Side; pokemon: string; type: string; turn: number }[]
  /** Pokemon on the field when turn 1 starts (ids into teams), per side. */
  leads?: Record<Side, string[]>
  megasUsed: { side: Side; pokemon: string; turn: number }[]
  openTeamSheets: boolean
  warnings: string[]
  parserVersion: string
  rulesVersion: string
}

export interface RosterEntry { id: string; name: string }

export interface ParseOptions {
  rules?: Partial<KORules>
  /** Drafted rosters keyed by Showdown side, for the roster-mismatch check. */
  rosters?: Partial<Record<Side, RosterEntry[]>>
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

/** One stay on the field. Credits point at a stint, so an Illusion reveal can
 *  move everything done while disguised onto the real Pokemon. */
interface Stint { monId: string; side: Side; /** Copied another Pokemon (Ditto): its moves and ability are not its own. */ transformed?: boolean }

/**
 * One line's worth of evidence, resolved after the log is read so an Illusion reveal moves it
 * to the real Pokemon. `lost` = from here on what it holds (or its ability) is no longer its own.
 */
type Clue =
  | { kind: 'move' | 'item' | 'ability' | 'tera'; by: Stint; value: string }
  | { kind: 'itemLost' | 'abilityLost' | 'switchedIn' | 'megaEvolved'; by: Stint }
  /** Trick / Switcheroo: each item shown belonged to the other side of the swap. */
  | { kind: 'swap'; a: Stint; b: Stint; owned: { by: Stint; value: string }[] }

interface Mon {
  id: string
  side: Side
  name: string
  species: string
  stints: number
  faints: number
  revived: boolean
}

interface Pending {
  cause: FaintCause
  credit?: Stint
  detail?: string
  /** Category for the rules table when not plain direct. */
  rule?: keyof KORules | 'direct'
}

const SUICIDE_MOVES = new Set(['explosion', 'selfdestruct', 'mistyexplosion', 'memento', 'healingwish', 'lunardance', 'finalgambit'])
const RECOIL_FROM = new Set(['recoil', 'supercellslam', 'highjumpkick', 'jumpkick', 'axekick', 'steelbeam', 'mindblown', 'chloroblast'])
const HAZARDS = new Set(['stealthrock', 'spikes', 'toxicspikes', 'stickyweb', 'gmaxsteelsurge'])
const WEATHER_DAMAGE = new Set(['sandstorm', 'hail'])
const FOE_ITEMS = new Set(['rockyhelmet', 'jabocaberry', 'rowapberry'])

/** Abilities that heal an ally: the only -heal lines whose [of] is the ability's owner. */
const ALLY_HEAL = new Set(['hospitality'])
/** Abilities that overwrite the ability of the Pokemon that touched them. */
const OVERWRITE_ABILITY = new Set(['mummy', 'lingeringaroma', 'wanderingspirit'])
/** "item: Life Orb" -> { kind: 'item', name: 'Life Orb' }. */
function effectOf(text: string | undefined): { kind: 'item' | 'ability'; name: string } | null {
  const m = text?.match(/^(item|ability):\s*(.+)$/)
  return m ? { kind: m[1] as 'item' | 'ability', name: m[2].trim() } : null
}

const toId = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const speciesOf = (details: string) => details.split(',')[0].trim()
const other = (side: Side): Side => (side === 'p1' ? 'p2' : 'p1')

/** "p2a: King of Nothing" -> { side, slot: 'a', name }; "p1: Regidrago" -> slot null. */
function parseIdent(ident: string): { side: Side; slot: string | null; name: string } | null {
  const m = ident.match(/^(p[12])([a-d])?:\s?(.*)$/)
  if (!m) return null
  return { side: m[1] as Side, slot: m[2] ?? null, name: m[3].trim() }
}

/** [from] / [of] / [spread] / [miss] tags after the positional args. */
function tags(parts: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const p of parts) {
    const m = p.match(/^\[(\w+)\]\s?(.*)$/)
    if (m) out[m[1]] = m[2]
  }
  return out
}

/** Battle lines that can show part of a set. Chat, joins, raw HTML and messages may contain any text, so they never count. */
const EVIDENCE_LINE = /^(?:move|cant|switch|drag|replace|detailschange|-(?!message$|hint$).+)$/

export function parseShowdownLog(log: string, options: ParseOptions = {}): ParsedGame {
  const rules: KORules = { ...DEFAULT_KO_RULES, ...options.rules }
  const players: Record<Side, string> = { p1: '', p2: '' }
  const teamSize: Record<Side, number> = { p1: 0, p2: 0 }
  const preview: Record<Side, string[]> = { p1: [], p2: [] }
  const mons = new Map<string, Mon>()
  const slots = new Map<string, Stint>() // "p1a" -> current stint
  const hazards: Record<Side, Map<string, Stint>> = { p1: new Map(), p2: new Map() }
  const status = new Map<string, { by?: Stint; rule: keyof KORules }>() // monId -> inflictor
  const afflictions = new Map<string, Map<string, Stint>>() // monId -> effect -> afflictor
  const perishBy = new Map<string, Stint>()
  const futureSight: Partial<Record<Side, Stint>> = {} // target side -> user
  const pending = new Map<string, Pending>() // monId -> cause of the HP reaching 0
  const justSwitched = new Set<string>() // monIds that entered since the last move
  const events: FaintEvent[] = []
  const pendingEvents: { event: FaintEvent; killer?: Stint; victim: Stint }[] = []
  const teraUsed: ParsedGame['teraUsed'] = []
  const megasUsed: ParsedGame['megasUsed'] = []
  let leads: Record<Side, string[]> | null = null
  const warnings: string[] = []
  const clues: Clue[] = []

  let gameType: 'singles' | 'doubles' = 'singles'
  let format = ''
  let bringCount: number | undefined
  let turn = 0
  let result: Side | 'tie' | null = null
  let forfeitedBy: Side | undefined
  let openTeamSheets = false
  let bestOf: ParsedGame['bestOf']
  let weather: { name: string; by?: Stint } | null = null
  let lastMove: { user: Stint; move: string; target?: Stint } | null = null
  const lastMoveBy = new Map<string, { move: string; target?: Stint }>() // monId -> its last move
  let perishSetter: Stint | undefined
  let futureSightEnd: { side: Side; by?: Stint } | null = null

  const monFor = (side: Side, name: string, details?: string): Mon => {
    const id = `${side}:${name}`
    let mon = mons.get(id)
    if (!mon) {
      mon = { id, side, name, species: details ? speciesOf(details) : name, stints: 0, faints: 0, revived: false }
      mons.set(id, mon)
    } else if (details && mon.stints === 0 && mon.species === mon.name) {
      mon.species = speciesOf(details)
    }
    return mon
  }

  /** Active idents resolve through the slot, so a disguised Zoroark is found
   *  by position; inactive idents ("p1: NAME") by name. */
  const stintOf = (ident: string | undefined): Stint | undefined => {
    if (!ident) return undefined
    const p = parseIdent(ident)
    if (!p) return undefined
    if (p.slot) {
      const s = slots.get(p.side + p.slot)
      if (s) return s
    }
    const mon = monFor(p.side, p.name)
    return { monId: mon.id, side: p.side }
  }

  /** The Pokemon an ident names, only if it is already in the battle (never "p2: PlayerName"). */
  const seenStint = (ident: string | undefined): Stint | undefined => {
    const p = ident ? parseIdent(ident) : null
    if (!p) return undefined
    return (p.slot && slots.get(p.side + p.slot)) || (mons.has(`${p.side}:${p.name}`) ? { monId: `${p.side}:${p.name}`, side: p.side } : undefined)
  }

  const clue = (kind: 'move' | 'item' | 'ability' | 'tera', by: Stint | undefined, value: string | undefined) => {
    if (!by || !value || value.startsWith('[')) return
    if (by.transformed && (kind === 'move' || kind === 'ability')) return
    if (kind === 'ability' && value.startsWith('Embody Aspect')) return // Ogerpon's Tera form, not the ability on its set
    clues.push({ kind, by, value: value.trim() })
  }
  const lost = (kind: 'itemLost' | 'abilityLost', by: Stint | undefined) => { if (by) clues.push({ kind, by }) }
  let swap: Extract<Clue, { kind: 'swap' }> | null = null

  /** Reads what one log line shows about sets: moves, items, abilities, Tera. */
  const readClues = (cmd: string, parts: string[], t: Record<string, string>) => {
    const self = seenStint(parts[1])
    const of = seenStint(t.of)
    const from = effectOf(t.from)
    const byTrick = /^move: (Trick|Switcheroo)$/i.test(t.from ?? '')

    if (cmd === '-item' || cmd === '-enditem') {
      if (byTrick) {
        // "-item X" = X now holds its partner's item; "-enditem X" = X gave its own away.
        const owner = !swap || !self ? undefined : cmd === '-enditem' ? self : swap.a.monId === self.monId ? swap.b : swap.a
        if (swap && owner && parts[2]) swap.owned.push({ by: owner, value: parts[2] })
        return
      }
      if (cmd === '-enditem') { clue('item', self, parts[2]); return lost('itemLost', self) }
      if (t.from === undefined || toId(from?.name ?? '') === 'frisk') {
        clue('item', self, parts[2])
        if (from) clue('ability', of, from.name)
        return
      }
      // Thief, Covet, Magician, Pickpocket, Bestow: the item was [of]'s. Harvest, Recycle, Pickup name nobody.
      clue('item', of, parts[2])
      lost('itemLost', of)
      lost('itemLost', self)
      if (from?.kind === 'ability') clue('ability', self, from.name)
      return
    }

    if (cmd === '-ability') {
      if (t.from === undefined) return clue('ability', self, parts[2])
      // Trace, Receiver: the ability shown was [of]'s; the tag names this Pokemon's own.
      if (from?.kind === 'ability') { clue('ability', self, from.name); clue('ability', of, parts[2]) }
      return lost('abilityLost', self)
    }
    if (cmd === '-endability') { clue('ability', self, parts[2]); return lost('abilityLost', self) }

    if (from?.kind === 'item') clue('item', of && FOE_ITEMS.has(toId(from.name)) ? of : self, from.name)
    if (from?.kind === 'ability') {
      const healsSelf = cmd === '-heal' && !ALLY_HEAL.has(toId(from.name))
      clue('ability', of && !healsSelf ? of : self, from.name)
    }

    switch (cmd) {
      case 'move': {
        // A move called by another effect (Metronome, Dancer, Magic Bounce, Instruct) is not evidence; Sleep Talk calls its user's own.
        const called = t.from !== undefined && !/^(move: )?Sleep Talk$/i.test(t.from)
        const special = t.zeffect !== undefined || /^(G-)?Max /.test(parts[2] ?? '') || parts[2] === 'Struggle'
        if (!called && !special) clue('move', self, parts[2])
        break
      }
      case 'cant':
      case '-block':
      case '-activate': {
        const effect = effectOf(parts[2])
        if (effect) clue(effect.kind, self, effect.name)
        if (effect && OVERWRITE_ABILITY.has(toId(effect.name))) lost('abilityLost', of)
        if (/^move: (Trick|Switcheroo)$/i.test(parts[2] ?? '') && self && of) {
          swap = { kind: 'swap', a: self, b: of, owned: [] }
          clues.push(swap)
        }
        if (/^move: Skill Swap$/i.test(parts[2] ?? '')) { lost('abilityLost', self); lost('abilityLost', of) }
        break
      }
      case '-mega':
        // |-mega|POKEMON|SPECIES|STONE; the stone is empty for Rayquaza. Its ability is the Mega's from here.
        clue('item', self, parts[3])
        if (self) clues.push({ kind: 'megaEvolved', by: self })
        break
      case '-terastallize':
        clue('tera', self, parts[2])
        break
      case '-transform':
        if (self) self.transformed = true
        break
    }
  }

  const ruleCredit = (rule: keyof KORules | 'direct'): KillType => (rule === 'direct' ? 'direct' : rules[rule])

  /** Builds the faint event from what made the HP reach 0. */
  const resolveFaint = (victim: Stint, p: Pending | undefined) => {
    const victimMon = mons.get(victim.monId)!
    let cause: FaintCause = p?.cause ?? 'unknown'
    let killer = p?.credit
    let rule: keyof KORules | 'direct' = p?.rule ?? 'direct'
    if (!p) {
      // No damage line: the user of a sacrificial move, or an unexplained faint.
      if (lastMove && lastMove.user.monId === victim.monId && SUICIDE_MOVES.has(lastMove.move)) {
        cause = 'explosion_self'
        rule = 'suicide'
        killer = undefined
      } else {
        cause = 'unknown'
        killer = undefined
        warnings.push(`Turn ${turn}: could not tell what made ${victimMon.species} faint. Check the credit.`)
      }
    }
    let credit: KillType = killer || cause === 'explosion_self' ? ruleCredit(rule) : 'none'
    if (killer && killer.side === victim.side && cause !== 'explosion_self') {
      // Own side: friendly fire for moves, self-team rule for hazards, weather and status.
      if (cause === 'move' || cause === 'future_sight') {
        cause = 'friendly_fire'
        credit = rules.friendlyFire
      } else {
        credit = rules.selfTeam
      }
      // Credit for own-side damage goes to nobody on that side.
      if (credit !== 'none') killer = lastActiveFoe(victim.side)
    }
    if (cause === 'explosion_self' && credit !== 'none') killer = lastActiveFoe(victim.side)
    if (cause === 'life_orb' || cause === 'self_damage') {
      killer = rules.selfDamage === 'none' ? undefined : lastActiveFoe(victim.side)
      credit = rules.selfDamage
    }
    if (!killer) credit = 'none'
    victimMon.faints += 1
    const event: FaintEvent = {
      turn,
      victimSide: victim.side,
      victim: victimMon.species,
      victimId: victimMon.id,
      cause,
      causeDetail: p?.detail,
      credit,
    }
    events.push(event)
    pendingEvents.push({ event, killer, victim })
  }

  /** An opposing active Pokemon, for credit that goes "to the opponent". */
  const lastActiveFoe = (side: Side): Stint | undefined => {
    const foe = other(side)
    for (const slot of ['a', 'b', 'c']) {
      const s = slots.get(foe + slot)
      if (s) return s
    }
    return undefined
  }

  const setPending = (target: Stint, p: Pending) => {
    pending.set(target.monId, p)
  }

  /** Cause for an HP-0 line, from its [from] / [of] tags and the battle state. */
  const causeFromDamage = (target: Stint, t: Record<string, string>): Pending => {
    const from = t.from
    if (from === undefined) {
      if (futureSightEnd && futureSightEnd.side === target.side) {
        return { cause: 'future_sight', credit: futureSightEnd.by, detail: 'Future Sight', rule: 'futureSight' }
      }
      if (lastMove) return { cause: 'move', credit: lastMove.user, detail: moveName.get(lastMove.move) ?? lastMove.move, rule: 'direct' }
      return { cause: 'unknown' }
    }
    const fromName = from.replace(/^(item|ability|move):\s*/i, '')
    const key = toId(fromName)
    const of = t.of ? stintOf(t.of) : undefined
    if (RECOIL_FROM.has(key)) {
      const mine = lastMoveBy.get(target.monId)
      return { cause: 'recoil', credit: mine?.target ?? lastActiveFoe(target.side), detail: fromName === 'Recoil' || fromName === 'recoil' ? 'Recoil' : fromName, rule: 'recoil' }
    }
    if (HAZARDS.has(key)) return { cause: 'hazard', credit: hazards[target.side].get(key), detail: fromName, rule: 'hazard' }
    if (WEATHER_DAMAGE.has(key)) return { cause: 'weather', credit: weather?.by, detail: fromName, rule: 'weather' }
    if (key === 'psn' || key === 'tox' || key === 'brn') {
      const s = status.get(target.monId)
      return { cause: 'status', credit: s?.by, detail: key === 'brn' ? 'Burn' : key === 'tox' ? 'Toxic' : 'Poison', rule: s?.rule ?? 'status' }
    }
    if (key === 'leechseed') return { cause: 'leech_seed', credit: of && of.side !== target.side ? of : afflictions.get(target.monId)?.get(key), detail: 'Leech Seed', rule: 'affliction' }
    if (key === 'saltcure') return { cause: 'salt_cure', credit: afflictions.get(target.monId)?.get(key), detail: 'Salt Cure', rule: 'affliction' }
    if (key === 'curse' || key === 'nightmare') return { cause: 'curse', credit: afflictions.get(target.monId)?.get(key), detail: fromName, rule: 'affliction' }
    if (key === 'confusion') return { cause: 'unknown', credit: afflictions.get(target.monId)?.get(key), detail: 'Confusion', rule: 'affliction' }
    if (t.partiallytrapped !== undefined || from.startsWith('move:')) {
      return { cause: 'trap', credit: afflictions.get(target.monId)?.get('trap') ?? of ?? lastActiveFoe(target.side), detail: fromName, rule: 'affliction' }
    }
    if (from.startsWith('item:')) {
      if (FOE_ITEMS.has(key) && of && of.side !== target.side) return { cause: 'rocky_helmet', credit: of, detail: fromName, rule: 'abilityItem' }
      return { cause: key === 'lifeorb' ? 'life_orb' : 'self_damage', detail: fromName, rule: 'selfDamage' }
    }
    if (from.startsWith('ability:')) {
      if (of && of.side !== target.side) return { cause: 'contact_ability', credit: of, detail: fromName, rule: 'abilityItem' }
      return { cause: 'self_damage', detail: fromName, rule: 'selfDamage' }
    }
    return { cause: 'unknown', credit: of && of.side !== target.side ? of : undefined, detail: fromName, rule: 'affliction' }
  }

  const moveName = new Map<string, string>()

  for (const rawLine of log.split('\n')) {
    const line = rawLine.replace(/\r$/, '')
    if (!line.startsWith('|')) continue
    const parts = line.slice(1).split('|')
    const cmd = parts[0]
    const t = tags(parts.slice(1))
    if (EVIDENCE_LINE.test(cmd)) readClues(cmd, parts, t)
    switch (cmd) {
      case 'player': {
        const side = parts[1] as Side
        if ((side === 'p1' || side === 'p2') && parts[2]) players[side] = parts[2]
        break
      }
      case 'gametype':
        gameType = parts[1] === 'doubles' ? 'doubles' : 'singles'
        break
      case 'tier':
        format = parts[1] ?? ''
        break
      case 'teamsize':
        if (parts[1] === 'p1' || parts[1] === 'p2') teamSize[parts[1]] = Number(parts[2]) || 0
        break
      case 'teampreview':
        bringCount = Number(parts[1]) || undefined
        break
      case 'poke':
        if (parts[1] === 'p1' || parts[1] === 'p2') preview[parts[1]].push(speciesOf(parts[2] ?? ''))
        break
      case 'showteam':
        openTeamSheets = true
        break
      case 'uhtml': {
        const m = (parts[2] ?? '').match(/Game (\d+)<\/strong> of [^>]*>a best-of-(\d+)/i)
        if (parts[1] === 'bestof' && m) bestOf = { game: Number(m[1]), of: Number(m[2]) }
        break
      }
      case 'turn':
        // The slots when turn 1 starts are the leads (after any Illusion reveal at the start).
        if (!leads) {
          const seen: Record<Side, string[]> = { p1: [], p2: [] }
          for (const stint of slots.values()) if (!seen[stint.side].includes(stint.monId)) seen[stint.side].push(stint.monId)
          leads = seen
        }
        turn = Number(parts[1]) || turn
        break
      case 'switch':
      case 'drag': {
        const p = parseIdent(parts[1] ?? '')
        if (!p || !p.slot) break
        const mon = monFor(p.side, p.name, parts[2])
        mon.stints += 1
        const stint: Stint = { monId: mon.id, side: p.side }
        slots.set(p.side + p.slot, stint)
        clues.push({ kind: 'switchedIn', by: stint })
        justSwitched.add(mon.id)
        break
      }
      case 'replace': {
        // Illusion ends: the slot's occupant was the Illusion user all along.
        const p = parseIdent(parts[1] ?? '')
        if (!p || !p.slot) break
        const stint = slots.get(p.side + p.slot)
        const real = monFor(p.side, p.name, parts[2])
        real.species = speciesOf(parts[2] ?? real.species)
        if (stint) {
          const fake = mons.get(stint.monId)
          if (fake && fake.id !== real.id) {
            fake.stints = Math.max(0, fake.stints - 1)
            real.stints += 1
            const moved = pending.get(fake.id)
            if (moved) { pending.delete(fake.id); pending.set(real.id, moved) }
            const s = status.get(fake.id)
            if (s) { status.delete(fake.id); status.set(real.id, s) }
          }
          stint.monId = real.id
        }
        break
      }
      case 'swap': {
        const p = parseIdent(parts[1] ?? '')
        const pos = Number(parts[2])
        if (!p || !p.slot || Number.isNaN(pos)) break
        const from = p.side + p.slot
        const to = p.side + 'abc'[pos]
        const a = slots.get(from)
        const b = slots.get(to)
        if (b) slots.set(from, b); else slots.delete(from)
        if (a) slots.set(to, a)
        break
      }
      case '-mega': {
        const s = stintOf(parts[1])
        if (s) megasUsed.push({ side: s.side, pokemon: mons.get(s.monId)!.species, turn })
        break
      }
      case '-terastallize': {
        const s = stintOf(parts[1])
        if (s) teraUsed.push({ side: s.side, pokemon: mons.get(s.monId)!.species, type: parts[2] ?? '', turn })
        break
      }
      case 'move': {
        const user = stintOf(parts[1])
        if (!user) break
        const move = toId(parts[2] ?? '')
        moveName.set(move, parts[2] ?? '')
        const target = parts[3] && !parts[3].startsWith('[') ? stintOf(parts[3]) : undefined
        lastMove = { user, move, target }
        lastMoveBy.set(user.monId, { move, target })
        justSwitched.clear()
        futureSightEnd = null
        break
      }
      case '-damage': {
        const target = stintOf(parts[1])
        if (!target) break
        if (/^0(\s|$)/.test(parts[2] ?? '')) setPending(target, causeFromDamage(target, t))
        break
      }
      case '-sidestart': {
        const side = (parts[1] ?? '').slice(0, 2) as Side
        const key = toId((parts[2] ?? '').replace(/^move:\s*/, ''))
        if ((side === 'p1' || side === 'p2') && HAZARDS.has(key) && lastMove) hazards[side].set(key, lastMove.user)
        break
      }
      case '-sideend': {
        const side = (parts[1] ?? '').slice(0, 2) as Side
        const key = toId((parts[2] ?? '').replace(/^move:\s*/, ''))
        if (side === 'p1' || side === 'p2') hazards[side].delete(key)
        break
      }
      case '-swapsideconditions': {
        const a = hazards.p1
        hazards.p1 = hazards.p2
        hazards.p2 = a
        break
      }
      case '-weather': {
        const name = toId(parts[1] ?? '')
        if (t.upkeep !== undefined) break
        if (name === 'none') { weather = null; break }
        weather = { name, by: t.of ? stintOf(t.of) : lastMove?.user }
        break
      }
      case '-status': {
        const target = stintOf(parts[1])
        if (!target) break
        let by: Stint | undefined
        let rule: keyof KORules = 'status'
        if (t.from && /^(item|ability):/.test(t.from)) {
          by = t.of ? stintOf(t.of) : target // Flame Orb / Toxic Orb: own item
          rule = by && by.side !== target.side ? 'abilityItem' : 'status'
        } else if (justSwitched.has(target.monId) && hazards[target.side].has('toxicspikes')) {
          by = hazards[target.side].get('toxicspikes')
        } else {
          by = lastMove?.user
        }
        status.set(target.monId, { by, rule })
        break
      }
      case '-curestatus': {
        const target = stintOf(parts[1])
        if (target) status.delete(target.monId)
        break
      }
      case '-start': {
        const target = stintOf(parts[1])
        if (!target) break
        const effect = (parts[2] ?? '').replace(/^move:\s*/, '')
        const key = toId(effect)
        if (key === 'futuresight' || key === 'doomdesire') {
          // Started on the user; it lands on the opposing side later.
          futureSight[other(target.side)] = target
          break
        }
        const perish = key.match(/^perish(\d)$/)
        if (perish) {
          if (perish[1] === '3' && perishSetter) perishBy.set(target.monId, perishSetter)
          if (perish[1] === '0') setPending(target, { cause: 'perish_song', credit: perishBy.get(target.monId), detail: 'Perish Song', rule: 'perish' })
          break
        }
        const by = t.of ? stintOf(t.of) : lastMove?.user
        const store = afflictions.get(target.monId) ?? new Map<string, Stint>()
        if (by) store.set(key, by)
        afflictions.set(target.monId, store)
        break
      }
      case '-activate': {
        const target = stintOf(parts[1])
        const effect = toId((parts[2] ?? '').replace(/^move:\s*/, ''))
        if (effect === 'destinybond' && target && lastMove && lastMove.user.monId !== target.monId) {
          setPending(lastMove.user, { cause: 'destiny_bond', credit: target, detail: 'Destiny Bond', rule: 'destinyBond' })
        } else if (target && ['bind', 'wrap', 'firespin', 'whirlpool', 'sandtomb', 'magmastorm', 'infestation', 'clamp', 'thundercage', 'snaptrap'].includes(effect)) {
          const store = afflictions.get(target.monId) ?? new Map<string, Stint>()
          const by = t.of ? stintOf(t.of) : lastMove?.user
          if (by) store.set('trap', by)
          afflictions.set(target.monId, store)
        }
        break
      }
      case '-fieldactivate':
        if (toId(parts[1] ?? '').includes('perishsong')) perishSetter = lastMove?.user
        break
      case '-end': {
        const effect = toId((parts[2] ?? '').replace(/^move:\s*/, ''))
        const target = stintOf(parts[1])
        if ((effect === 'futuresight' || effect === 'doomdesire') && target) {
          futureSightEnd = { side: target.side, by: futureSight[target.side] }
        }
        break
      }
      case '-heal': {
        if (!/Revival Blessing/i.test(t.from ?? '')) break
        const p = parseIdent(parts[1] ?? '')
        if (!p) break
        const mon = monFor(p.side, p.name)
        mon.revived = true
        const last = [...events].reverse().find(e => e.victimId === mon.id && !e.undoneByRevival)
        if (last) last.undoneByRevival = true
        break
      }
      case 'faint': {
        const victim = stintOf(parts[1])
        if (!victim) break
        resolveFaint(victim, pending.get(victim.monId))
        pending.delete(victim.monId)
        // Leave the slot empty: the next |switch| fills it.
        const p = parseIdent(parts[1] ?? '')
        if (p?.slot) slots.delete(p.side + p.slot)
        break
      }
      case '-message': {
        const m = (parts[1] ?? '').match(/^(.+) forfeited\.$/)
        if (m) forfeitedBy = m[1] === players.p1 ? 'p1' : m[1] === players.p2 ? 'p2' : forfeitedBy
        break
      }
      case 'win':
        result = parts[1] === players.p1 ? 'p1' : parts[1] === players.p2 ? 'p2' : result
        break
      case 'tie':
        result = 'tie'
        break
    }
  }

  // Resolve credits now that every Illusion reveal is known.
  for (const { event, killer } of pendingEvents) {
    if (!killer || event.credit === 'none') { delete event.killerSide; continue }
    const killerMon = mons.get(killer.monId)
    if (!killerMon) continue
    event.killerSide = killerMon.side
    event.killer = killerMon.species
    event.killerId = killerMon.id
  }

  if (!result) {
    result = 'tie'
    warnings.push('The replay has no winner. It may be unfinished.')
  }
  if (/random/i.test(format)) warnings.push('This is a random battle, not a draft league game.')
  for (const side of ['p1', 'p2'] as const) {
    if (!teamSize[side]) teamSize[side] = bringCount ?? Math.max(1, [...mons.values()].filter(m => m.side === side && m.stints > 0).length)
  }

  // Forfeit: each Pokemon the forfeiter still had counts per the forfeit rule.
  if (forfeitedBy && result !== 'tie' && rules.forfeit !== 'none') {
    const winner = result
    const alive = [...mons.values()].filter(m => m.side === forfeitedBy && m.stints > 0 && !isDead(m.id))
    const unseen = Math.max(0, teamSize[forfeitedBy] - deaths(forfeitedBy) - alive.length)
    for (const m of alive) {
      events.push({ turn, victimSide: forfeitedBy, victim: m.species, victimId: m.id, killerSide: winner, cause: 'forfeit', credit: rules.forfeit })
    }
    for (let i = 0; i < unseen; i++) {
      events.push({ turn, victimSide: forfeitedBy, victim: 'Unrevealed Pokémon', victimId: `${forfeitedBy}:?${i}`, killerSide: winner, cause: 'forfeit', credit: rules.forfeit })
    }
  }

  function isDead(monId: string) {
    return events.some(e => e.victimId === monId && !e.undoneByRevival)
  }
  function deaths(side: Side) {
    return new Set(events.filter(e => e.victimSide === side && !e.undoneByRevival).map(e => e.victimId)).size
  }

  const revealed = resolveClues(clues)
  const teams: Record<Side, ParsedPokemon[]> = { p1: [], p2: [] }
  for (const m of mons.values()) {
    if (m.stints === 0 && !preview[m.side].length) continue
    teams[m.side].push({
      id: m.id,
      species: m.species,
      nickname: m.name !== m.species ? m.name : undefined,
      brought: m.stints > 0,
      fainted: isDead(m.id),
      revived: m.revived,
      directKOs: 0,
      passiveKOs: 0,
      ...(revealed.has(m.id) ? { revealed: revealed.get(m.id) } : {}),
    })
  }
  // Team preview Pokemon that never came in still belong on the sheet.
  for (const side of ['p1', 'p2'] as const) {
    for (const species of preview[side]) {
      const base = species.replace(/-\*$/, '')
      const seen = teams[side].some(p => sameSpecies(p.species, base))
      if (!seen) teams[side].push({ id: `${side}:preview:${base}`, species: base, brought: false, fainted: false, revived: false, directKOs: 0, passiveKOs: 0 })
    }
    teams[side] = teams[side].filter(p => p.brought || preview[side].length > 0)
  }

  const game: ParsedGame = {
    source: 'showdown',
    format,
    gameType,
    teamSize,
    bringCount,
    players,
    result,
    forfeitedBy,
    score: { p1: 0, p2: 0 },
    turns: turn,
    bestOf,
    teams,
    events,
    teraUsed,
    ...(leads ? { leads } : {}),
    megasUsed,
    openTeamSheets,
    warnings,
    parserVersion: PARSER_VERSION,
    rulesVersion: RULES_VERSION(rules),
  }
  if (options.rosters) applyRosters(game, options.rosters)
  return recount(game)
}

/** Clues in log order -> what each Pokemon brought. The first own item and ability win; Mega Evolution drops the base ability, so only the Mega's own is kept. */
function resolveClues(clues: readonly Clue[]): Map<string, RevealedSet> {
  const out = new Map<string, RevealedSet>()
  const itemGone = new Set<string>()
  const abilityGone = new Set<string>()
  const of = (id: string) => {
    const set = out.get(id) ?? { moves: [] }
    out.set(id, set)
    return set
  }
  const ownItem = (id: string, value: string) => { if (!itemGone.has(id)) of(id).item ??= value }
  for (const c of clues) {
    if (c.kind === 'swap') {
      for (const o of c.owned) ownItem(o.by.monId, o.value)
      itemGone.add(c.a.monId).add(c.b.monId)
      continue
    }
    const id = c.by.monId
    switch (c.kind) {
      case 'move': {
        const set = of(id)
        if (!set.moves.includes(c.value)) set.moves.push(c.value)
        break
      }
      case 'item': ownItem(id, c.value); break
      case 'ability':
        if (!abilityGone.has(id)) of(id).ability ??= c.value
        break
      case 'tera': of(id).tera ??= c.value; break
      case 'itemLost': itemGone.add(id); break
      case 'abilityLost': abilityGone.add(id); break
      // Leaving the field restores the ability (Skill Swap, Gastro Acid...); a lost item stays lost.
      case 'switchedIn': abilityGone.delete(id); break
      case 'megaEvolved': delete of(id).ability; abilityGone.delete(id); break
    }
  }
  return out
}

/** Same species ignoring a Mega / hidden forme suffix ("Urshifu-*", "Froslass-Mega"). */
export function sameSpecies(a: string, b: string): boolean {
  const norm = (s: string) => toId(s.replace(/-\*$/, '').replace(/-(mega(-[xy])?|primal|tera)$/i, ''))
  const x = norm(a)
  const y = norm(b)
  if (x === y) return true
  const base = (s: string) => toId(s.split('-')[0])
  return a.endsWith('-*') || b.endsWith('-*') ? base(a) === base(b) : false
}

/** Roster entry whose name is this species or its base forme. */
export function matchRosterEntry(species: string, roster: RosterEntry[]): RosterEntry | undefined {
  return roster.find(r => toId(r.name) === toId(species))
    ?? roster.find(r => sameSpecies(r.name, species))
    ?? roster.find(r => toId(r.name.split('-')[0]) === toId(species.split('-')[0]) && species.includes('-') !== r.name.includes('-'))
}

function applyRosters(game: ParsedGame, rosters: Partial<Record<Side, RosterEntry[]>>) {
  for (const side of ['p1', 'p2'] as const) {
    const roster = rosters[side]
    if (!roster?.length) continue
    for (const mon of game.teams[side]) {
      const entry = matchRosterEntry(mon.species, roster)
      if (entry) mon.rosterEntryId = entry.id
      else if (mon.brought) game.warnings.push(`${mon.species} is not on ${game.players[side] || side}'s drafted roster. A commissioner should check it.`)
    }
  }
}

/** Recomputes per-Pokemon K, faints and the survivor score from the events
 *  (run again after a coach changes a credit). */
export function recount(game: ParsedGame): ParsedGame {
  const teams: Record<Side, ParsedPokemon[]> = {
    p1: game.teams.p1.map(p => ({ ...p, directKOs: 0, passiveKOs: 0 })),
    p2: game.teams.p2.map(p => ({ ...p, directKOs: 0, passiveKOs: 0 })),
  }
  const live = game.events.filter(e => !e.undoneByRevival)
  for (const e of live) {
    if (!e.killerId || !e.killerSide || e.credit === 'none') continue
    const killer = teams[e.killerSide].find(p => p.id === e.killerId)
    if (!killer) continue
    if (e.credit === 'direct') killer.directKOs += 1
    else killer.passiveKOs += 1
  }
  for (const side of ['p1', 'p2'] as const) {
    for (const p of teams[side]) p.fainted = live.some(e => e.victimId === p.id)
  }
  const down = (side: Side) => new Set(live.filter(e => e.victimSide === side).map(e => e.victimId)).size
  const score = {
    p1: Math.max(0, game.teamSize.p1 - down('p1')),
    p2: Math.max(0, game.teamSize.p2 - down('p2')),
  }
  return { ...game, teams, score }
}

/** KOs credited to a side (direct + passive, revivals undone). */
export function sideKills(game: ParsedGame, side: Side): number {
  return game.events.filter(e => !e.undoneByRevival && e.killerSide === side && e.credit !== 'none').length
}

/** Cycles a coach override on one event: direct -> passive -> none -> direct. */
export function cycleCredit(game: ParsedGame, index: number): ParsedGame {
  const next: Record<KillType, KillType> = { direct: 'passive', passive: 'none', none: 'direct' }
  const events = game.events.map((e, i) => (i === index ? { ...e, credit: next[e.credit], overridden: true } : e))
  return recount({ ...game, events })
}

/**
 * Which Showdown side is the home coach. Saved Showdown names win; otherwise
 * the side whose Pokemon match the home roster better. `confident` is false
 * when neither tells them apart, so the UI asks the submitter.
 */
export function assignSides(
  game: ParsedGame,
  home: { showdownName?: string | null; roster: RosterEntry[] },
  away: { showdownName?: string | null; roster: RosterEntry[] },
): { homeSide: Side; confident: boolean } {
  const name = (s?: string | null) => toId(s ?? '')
  const p1 = name(game.players.p1)
  const p2 = name(game.players.p2)
  if (name(home.showdownName) && name(home.showdownName) === p1) return { homeSide: 'p1', confident: true }
  if (name(home.showdownName) && name(home.showdownName) === p2) return { homeSide: 'p2', confident: true }
  if (name(away.showdownName) && name(away.showdownName) === p1) return { homeSide: 'p2', confident: true }
  if (name(away.showdownName) && name(away.showdownName) === p2) return { homeSide: 'p1', confident: true }
  const hits = (side: Side, roster: RosterEntry[]) =>
    game.teams[side].filter(p => p.brought && matchRosterEntry(p.species, roster)).length
  const straight = hits('p1', home.roster) + hits('p2', away.roster)
  const crossed = hits('p2', home.roster) + hits('p1', away.roster)
  if (straight === crossed) return { homeSide: 'p1', confident: false }
  return { homeSide: straight > crossed ? 'p1' : 'p2', confident: true }
}

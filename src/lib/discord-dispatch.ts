/**
 * Server-side Discord posts (webhook MVP). Every function here reads its facts
 * from the database with the service role, never from the caller, posts once
 * (last_pick_posted / posted_keys claim the post before sending) and never
 * throws: a Discord problem must not fail a pick or a result.
 */
import { after } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/supabase'
import { createLogger } from '@/lib/logger'
import { parseDraftClockSettings, turnDeadlineWithClock, type TurnClockState } from '@/lib/draft-clock'
import { matchScore, rankStandings, readStandingsTiebreak, toStandingsGames, type StandingsMatch } from '@/lib/league-standings'
import { getPokemonImageChain, formatPokemonName } from '@/utils/pokemon'
import {
  draftResultsPayloads,
  matchResultPayload,
  onTheClockPayload,
  pickMadePayload,
  quietHoursActive,
  sendDiscordWebhook,
  standingsPayload,
  tradePayload,
  freeAgencyPayload,
  weeklyMatchupsPayloads,
  escapeDiscord,
  isDiscordSnowflake,
  type DiscordPayload,
} from '@/lib/discord-webhook'

const log = createLogger('discord-dispatch')

/** Runs Discord work after the response. after() throws outside a request
 *  scope; Discord must never fail the pick or result that triggered it. */
export function afterResponse(task: () => Promise<unknown>): void {
  try {
    after(() => task().catch(err => log.warn('discord task failed', err)))
  } catch (err) {
    log.warn('could not schedule discord task', err)
  }
}

type Db = SupabaseClient<Database>
type Settings = Database['public']['Tables']['discord_settings']['Row']

export type DiscordEvent = 'lobbyJoin' | 'onTheClock' | 'pickMade' | 'draftResults' | 'trade' | 'freeAgency' | 'matchResult' | 'weeklyMatchups' | 'standings'

/** posted_keys entry for the one draft-results post; the results launchpad reads it as "posted". */
export const DRAFT_RESULTS_KEY = 'draftResults'

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://draftpokemon.com').replace(/\/+$/, '')
const POSTED_KEYS_KEPT = 200

export async function loadDiscordSettings(db: Db, draftId: string): Promise<Settings | null> {
  const { data, error } = await db.from('discord_settings').select('*').eq('draft_id', draftId).maybeSingle()
  if (error) {
    // Missing table (migration 060 not applied) or a read error: Discord is simply off.
    log.warn('discord settings unavailable', error.message)
    return null
  }
  return data
}

const enabled = (s: Settings, event: DiscordEvent) => s.events?.[event] !== false
const leagueHook = (s: Settings) => s.league_webhook_url || s.draft_webhook_url
const quietNow = (s: Settings) => quietHoursActive(new Date(), s.quiet_hours)

/** Sends and records the delivery status shown in settings. */
async function deliver(db: Db, s: Settings, url: string | null, payloads: DiscordPayload[]): Promise<boolean> {
  if (!url || payloads.length === 0) return false
  let ok = true
  let lastError: string | null = null
  let status: number | undefined
  for (const payload of payloads) {
    const result = await sendDiscordWebhook(url, payload)
    status = result.status
    if (!result.ok) { ok = false; lastError = result.error ?? `HTTP ${result.status ?? '?'}`; break }
  }
  await db.from('discord_settings').update({
    last_status: ok ? `ok${status ? ` (${status})` : ''}` : 'failed',
    last_error: ok ? null : lastError,
    last_sent_at: new Date().toISOString(),
    failure_count: ok ? 0 : s.failure_count + 1,
  }).eq('draft_id', s.draft_id)
  return ok
}

/** Claims a one-off post key before sending. The discord_claim_post_key RPC claims it in one
 *  guarded UPDATE, so of two simultaneous dispatches only one posts. Throws when the claim
 *  cannot be made: that is not "already posted". */
export async function claimKey(db: Db, s: Settings, key: string): Promise<boolean> {
  if (s.posted_keys.includes(key)) return false
  const rpc = await db.rpc('discord_claim_post_key', { p_draft_id: s.draft_id, p_key: key, p_keep: POSTED_KEYS_KEPT })
  if (!rpc.error) return rpc.data === true
  // Until migration 20261227160000 is applied the RPC is missing: keep the old read-then-write claim.
  if (rpc.error.code !== 'PGRST202' && rpc.error.code !== '42883') throw new Error(rpc.error.message)
  const { error } = await db.from('discord_settings')
    .update({ posted_keys: [...s.posted_keys, key].slice(-POSTED_KEYS_KEPT) })
    .eq('draft_id', s.draft_id)
  if (error) throw new Error(error.message)
  return true
}

async function safely<T>(what: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn()
  } catch (err) {
    log.error(`discord ${what} failed`, err)
    return null
  }
}

// ---------------------------------------------------------------------------
// Lobby: a player joined
// ---------------------------------------------------------------------------

/** Tells the draft channel, once per team, that a player took a seat. Mentions the host when their Discord id is saved. */
export function announceLobbyJoin(db: Db, draftId: string, teamId: string): Promise<void | null> {
  return safely('lobby join', async () => {
    const s = await loadDiscordSettings(db, draftId)
    if (!s?.draft_webhook_url || !enabled(s, 'lobbyJoin')) return
    const [{ data: draft }, { data: teams }] = await Promise.all([
      db.from('drafts').select('room_code, status, host_id, max_teams, settings').eq('id', draftId).maybeSingle(),
      db.from('teams').select('id, name, owner_id').eq('draft_id', draftId),
    ])
    const team = teams?.find(t => t.id === teamId)
    if (!draft || !teams || !team || draft.status !== 'setup') return
    if (!(await claimKey(db, s, `join:${teamId}`))) return
    const quiet = s.quiet_hours ? quietNow(s) : quietHoursActive(new Date(), parseDraftClockSettings(draft.settings).quietHours)
    const hostTeam = teams.find(t => t.owner_id === draft.host_id)
    const saved = (hostTeam && s.coach_discord_ids?.[hostTeam.id]) || ''
    const host = !quiet && isDiscordSnowflake(saved) ? saved : null
    const lines = [`${host ? `<@${host}> ` : ''}**${escapeDiscord(team.name)}** joined, ${teams.length}/${draft.max_teams}.${teams.length >= 2 ? ' You can start now.' : ''}`]
    // A tournament lobby lives at another address, so it gets no link.
    if ((draft.settings as { tournamentOnly?: unknown } | null)?.tournamentOnly !== true) lines.push(`<${SITE}/draft/${draft.room_code ?? draftId}>`)
    await deliver(db, s, s.draft_webhook_url, [{
      username: 'DraftPokemon',
      content: lines.join('\n'),
      allowed_mentions: host ? { parse: [], users: [host] } : { parse: [] },
      embeds: [],
    }])
  })
}

// ---------------------------------------------------------------------------
// Draft: pick made + on the clock
// ---------------------------------------------------------------------------

/** Posts every pick since the last post, then who is on the clock. */
export function announceDraftProgress(db: Db, draftId: string): Promise<void | null> {
  return safely('draft progress', async () => {
    const s = await loadDiscordSettings(db, draftId)
    if (!s?.draft_webhook_url) return

    const [{ data: draft }, { data: teams }, { data: picks }] = await Promise.all([
      db.from('drafts').select('id, room_code, status, format, current_turn, current_round, turn_started_at, settings').eq('id', draftId).maybeSingle(),
      db.from('teams').select('id, name, owner_id, budget_remaining, draft_order').eq('draft_id', draftId),
      db.from('picks').select('id, team_id, pokemon_id, pokemon_name, cost, pick_order').eq('draft_id', draftId).order('pick_order', { ascending: true }),
    ])
    if (!draft || !teams || !picks) return
    const total = picks.length
    const fresh = picks.slice(s.last_pick_posted)
    const turn = draft.status === 'active' ? draft.current_turn ?? 0 : 0
    const turnChanged = turn > 0 && turn !== s.last_turn_posted
    if (fresh.length === 0 && !turnChanged) return
    // Claim before sending (compare-and-set), so two callers never both post.
    const { data: claimed } = await db.from('discord_settings')
      .update({ last_pick_posted: total, last_turn_posted: turn || s.last_turn_posted })
      .eq('draft_id', draftId)
      .eq('last_pick_posted', s.last_pick_posted)
      .eq('last_turn_posted', s.last_turn_posted)
      .select('draft_id')
    if (!claimed?.length) return

    const settings = (draft.settings ?? {}) as Record<string, unknown>
    const rosterMax = Number(settings.maxPokemonPerTeam ?? settings.pokemonPerTeam ?? 6) || 6
    const draftUrl = `${SITE}/draft/${draft.room_code ?? draft.id}`
    const teamName = (id: string) => teams.find(t => t.id === id)?.name ?? 'A coach'
    const countFor = (id: string) => picks.filter(p => p.team_id === id).length
    // No Discord-only quiet hours: the draft's night pause also silences mentions.
    const quiet = s.quiet_hours ? quietNow(s) : quietHoursActive(new Date(), parseDraftClockSettings(draft.settings).quietHours)

    // Who is on the clock now (active snake drafts only).
    let next: { teamId: string; name: string; round: number; pick: number } | null = null
    if (draft.status === 'active' && draft.format === 'snake' && draft.current_turn != null) {
      const { data: teamId } = await db.rpc('get_current_team_id', {
        p_draft_id: draftId, p_turn: draft.current_turn, p_total_teams: teams.length,
      })
      if (typeof teamId === 'string') next = { teamId, name: teamName(teamId), round: draft.current_round, pick: draft.current_turn }
    }
    const ids = s.coach_discord_ids ?? {}

    const payloads: DiscordPayload[] = []
    if (enabled(s, 'pickMade')) {
      for (const p of fresh.slice(-5)) { // a burst (catch-up) posts the last five only
        payloads.push(pickMadePayload({
          coachName: teamName(p.team_id),
          pokemonName: formatPokemonName(p.pokemon_name),
          spriteUrl: getPokemonImageChain(p.pokemon_id, p.pokemon_name)[0] ?? null,
          draftUrl,
          cost: p.cost,
          budgetLeft: teams.find(t => t.id === p.team_id)?.budget_remaining ?? null,
          rosterCount: countFor(p.team_id),
          rosterMax,
          next: p === fresh[fresh.length - 1] && next ? { discordUserId: ids[next.teamId] ?? null, coachName: next.name, round: next.round, pick: next.pick } : null,
          quiet,
        }))
      }
    }
    if (next && turnChanged && enabled(s, 'onTheClock')) {
      const clock = parseDraftClockSettings(draft.settings)
      const deadline = draft.turn_started_at && clock.timeLimit > 0
        ? turnDeadlineWithClock(draft.turn_started_at, clock.timeLimit, clock.quietHours, draft.settings as TurnClockState | null)
        : null
      payloads.push(onTheClockPayload({
        discordUserId: ids[next.teamId] ?? null,
        coachName: next.name,
        round: next.round,
        pick: next.pick,
        draftUrl,
        deadlineUnix: deadline ? Math.floor(deadline.getTime() / 1000) : null,
        budgetLeft: teams.find(t => t.id === next!.teamId)?.budget_remaining ?? null,
        rosterCount: countFor(next.teamId),
        rosterMax,
        quiet,
      }))
    }
    await deliver(db, s, s.draft_webhook_url, payloads)
  })
}

// ---------------------------------------------------------------------------
// Draft: results (host / commissioner button on the results page)
// ---------------------------------------------------------------------------

/**
 * Posts the finished draft's rosters once. The caller must already have
 * checked the user is the host or commissioner. A failed delivery gives the
 * claim back so the button can be pressed again.
 */
export async function postDraftResults(db: Db, draftId: string): Promise<{ ok: boolean; alreadyPosted?: boolean; error?: string }> {
  const s = await loadDiscordSettings(db, draftId)
  const url = s ? s.draft_webhook_url || s.league_webhook_url : null
  if (!s || !url) return { ok: false, error: 'Connect a Discord webhook first.' }
  if (!enabled(s, 'draftResults')) return { ok: false, error: 'Draft results posts are turned off in the Discord settings.' }

  const [{ data: draft }, { data: teams }, { data: picks }, { data: participants }] = await Promise.all([
    db.from('drafts').select('id, name, room_code, status').eq('id', draftId).maybeSingle(),
    db.from('teams').select('id, name, budget_remaining, draft_order').eq('draft_id', draftId),
    db.from('picks').select('team_id, pokemon_name, cost, pick_order').eq('draft_id', draftId).order('pick_order', { ascending: true }),
    db.from('participants').select('team_id, display_name').eq('draft_id', draftId),
  ])
  if (!draft || !teams || !picks) return { ok: false, error: 'Could not read the draft.' }
  if (draft.status !== 'completed') return { ok: false, error: 'The draft is not finished yet.' }
  const claimed = await safely('draft results claim', () => claimKey(db, s, DRAFT_RESULTS_KEY))
  if (claimed === null) return { ok: false, error: 'Could not post the draft results. Try again.' }
  if (!claimed) return { ok: true, alreadyPosted: true }

  const payloads = draftResultsPayloads({
    draftName: draft.name || 'Draft',
    resultsUrl: `${SITE}/draft/${draft.room_code ?? draft.id}/results`,
    teams: [...teams].sort((a, b) => a.draft_order - b.draft_order).map(t => {
      const mine = picks.filter(p => p.team_id === t.id)
      return {
        name: t.name,
        coach: participants?.find(p => p.team_id === t.id)?.display_name ?? null,
        picks: mine.map(p => ({ name: formatPokemonName(p.pokemon_name), cost: p.cost })),
        spent: mine.reduce((n, p) => n + (p.cost ?? 0), 0),
        budgetLeft: t.budget_remaining,
      }
    }),
  })
  if (await deliver(db, s, url, payloads)) return { ok: true }
  // Give the claim back (re-read so a key claimed meanwhile is kept).
  const { data: row } = await db.from('discord_settings').select('posted_keys').eq('draft_id', draftId).maybeSingle()
  if (row) await db.from('discord_settings').update({ posted_keys: row.posted_keys.filter(k => k !== DRAFT_RESULTS_KEY) }).eq('draft_id', draftId)
  return { ok: false, error: 'Discord did not accept the post. See the delivery status.' }
}

// ---------------------------------------------------------------------------
// League: result, trade, free agency, weekly matchups, standings
// ---------------------------------------------------------------------------

async function leagueContext(db: Db, leagueId: string) {
  const { data: league } = await db.from('leagues').select('id, name, draft_id, league_type, settings').eq('id', leagueId).maybeSingle()
  if (!league) return null
  const s = await loadDiscordSettings(db, league.draft_id)
  if (!s || !leagueHook(s)) return null
  return { league, s }
}

/** Conference B's cross-conference matches are stored under Conference A (same rule as LeagueService). */
async function crossConferenceSource(db: Db, league: { draft_id: string; league_type: string }): Promise<string | null> {
  if (league.league_type !== 'split_conference_b') return null
  const { data, error } = await db.from('leagues').select('id')
    .eq('draft_id', league.draft_id).eq('league_type', 'split_conference_a').maybeSingle()
  if (error) throw new Error(error.message)
  return data?.id ?? null
}

type MatchRow = Pick<Database['public']['Tables']['matches']['Row'],
  'id' | 'home_team_id' | 'away_team_id' | 'status' | 'winner_team_id' | 'home_score' | 'away_score' | 'notes'>

const toStandingsMatch = (m: MatchRow): StandingsMatch => ({
  id: m.id, homeTeamId: m.home_team_id, awayTeamId: m.away_team_id, status: m.status,
  winnerTeamId: m.winner_team_id, homeScore: m.home_score, awayScore: m.away_score, notes: m.notes,
})

const linkOk = (u: unknown): u is string => typeof u === 'string' && /^https:\/\//.test(u)

/** Posts a completed match once: score, replay / VOD links, top performer. */
export function announceMatchResult(db: Db, matchId: string): Promise<void | null> {
  return safely('match result', async () => {
    const { data: match } = await db.from('matches')
      .select('id, league_id, week_number, status, home_team_id, away_team_id, home_score, away_score, winner_team_id, notes')
      .eq('id', matchId).maybeSingle()
    if (!match || match.status !== 'completed') return
    const ctx = await leagueContext(db, match.league_id)
    if (!ctx || !enabled(ctx.s, 'matchResult')) return
    if (!(await claimKey(db, ctx.s, `match:${matchId}`))) return
    const [{ data: teams }, { data: games }] = await Promise.all([
      db.from('teams').select('id, name').in('id', [match.home_team_id, match.away_team_id]),
      db.from('match_games').select('winner_team_id').eq('match_id', matchId),
    ])
    const won = (id: string) => (games ?? []).filter(g => g.winner_team_id === id).length
    // home_score / away_score are KO totals; matchScore prints games won, as every page does.
    const [homeScore, awayScore] = matchScore({ ...toStandingsMatch(match), gameWins: [won(match.home_team_id), won(match.away_team_id)] })
    const name = (id: string) => teams?.find(t => t.id === id)?.name ?? 'Team'
    const report = readReport(match.notes)
    const payload = matchResultPayload({
      week: match.week_number,
      homeName: name(match.home_team_id),
      awayName: name(match.away_team_id),
      homeScore,
      awayScore,
      replayUrls: report.replayUrls,
      vodUrls: report.vodUrls,
      topPerformer: report.topPerformer,
    })
    // The winner is winner_team_id, never the score: a KO total can favour the loser.
    if (match.winner_team_id) {
      const embed = payload.embeds![0]
      embed.fields = [{ name: 'Winner', value: escapeDiscord(name(match.winner_team_id)), inline: false }, ...(embed.fields ?? [])]
    }
    await deliver(db, ctx.s, leagueHook(ctx.s), [payload])
  })
}

/** Replay / VOD links and the top KO scorer from the approved submission. */
export function readReport(notes: string | null): { replayUrls: string[]; vodUrls: string[]; topPerformer: string | null } {
  let parsed: Record<string, unknown> = {}
  try { parsed = notes ? JSON.parse(notes) : {} } catch { /* legacy plain-text note */ }
  type Game = { gameNumber?: unknown; replayUrl?: unknown; youtube?: { url?: unknown }; kills?: Array<{ name?: unknown; direct?: unknown; passive?: unknown }> }
  type Submission = { report?: { games?: Game[] }; replayUrls?: Record<string, unknown> }
  const subs = (parsed.submissions ?? {}) as Record<string, Submission | undefined>
  // Same rule as reportOf in scouting.ts: a recorded approval counts that side only (null = neither), an open dispute nobody.
  // Otherwise the coaches agreed: the side that sent game details, home first.
  const agreed = parsed.approvedSide === undefined && parsed.confirmationStatus !== 'disputed'
  const sub = agreed ? [subs.home, subs.away].find(s => s?.report?.games?.length) ?? subs.home ?? subs.away
    : subs[String(parsed.approvedSide)]
  const gamesOf = (s?: Submission) => Array.isArray(s?.report?.games) ? s.report.games : []
  const replaysOf = (s?: Submission) => Object.fromEntries([
    ...Object.entries(s?.replayUrls ?? {}),
    ...gamesOf(s).map((g, i) => [String(g.gameNumber ?? i + 1), g.replayUrl] as const),
  ].filter((e): e is [string, string] => linkOk(e[1])))
  const games = gamesOf(sub)
  // Agreed coaches may each have linked different games; for the same game the kept report's link wins.
  const replayUrls = Object.values({ ...(agreed && { ...replaysOf(subs.home), ...replaysOf(subs.away) }), ...replaysOf(sub) })
  const vodUrls = games.map(g => g.youtube?.url).filter(linkOk)
  const tally = new Map<string, { direct: number; passive: number }>()
  for (const g of games) {
    for (const k of g.kills ?? []) {
      if (typeof k.name !== 'string') continue
      const t = tally.get(k.name) ?? { direct: 0, passive: 0 }
      t.direct += Number(k.direct) || 0
      t.passive += Number(k.passive) || 0
      tally.set(k.name, t)
    }
  }
  const best = [...tally.entries()].sort((a, b) => (b[1].direct + b[1].passive) - (a[1].direct + a[1].passive))[0]
  const topPerformer = best && best[1].direct + best[1].passive > 0
    ? `${best[0]} — ${best[1].direct + best[1].passive} KO (${best[1].direct} direct, ${best[1].passive} passive)`
    : null
  return { replayUrls: [...new Set(replayUrls)], vodUrls: [...new Set(vodUrls)], topPerformer }
}

/** Posts a completed trade once. */
export function announceTrade(db: Db, tradeId: string): Promise<void | null> {
  return safely('trade', async () => {
    const { data: trade } = await db.from('trades')
      .select('id, league_id, status, team_a_id, team_b_id, team_a_gives, team_b_gives, completed_at')
      .eq('id', tradeId).maybeSingle()
    if (!trade || trade.status !== 'completed') return
    const ctx = await leagueContext(db, trade.league_id)
    if (!ctx || !enabled(ctx.s, 'trade')) return
    if (!(await claimKey(db, ctx.s, `trade:${tradeId}`))) return
    const pickIds = [...trade.team_a_gives, ...trade.team_b_gives]
    const [{ data: teams }, { data: picks }] = await Promise.all([
      db.from('teams').select('id, name').in('id', [trade.team_a_id, trade.team_b_id]),
      pickIds.length ? db.from('picks').select('id, pokemon_name, cost').in('id', pickIds) : Promise.resolve({ data: [] as { id: string; pokemon_name: string; cost: number }[] }),
    ])
    const name = (id: string) => escapeDiscord(teams?.find(t => t.id === id)?.name ?? 'Team')
    const mons = (ids: string[]) => ids.map(id => picks?.find(p => p.id === id)).filter(Boolean)
      .map(p => `${escapeDiscord(formatPokemonName(p!.pokemon_name))} (${p!.cost})`).join(' + ') || 'nothing'
    await deliver(db, ctx.s, leagueHook(ctx.s), [tradePayload({
      title: 'Trade approved',
      lines: [
        `**${name(trade.team_a_id)}** sends ${mons(trade.team_a_gives)} → **${name(trade.team_b_id)}**`,
        `**${name(trade.team_b_id)}** sends ${mons(trade.team_b_gives)} → **${name(trade.team_a_id)}**`,
      ],
      effectiveUnix: trade.completed_at ? Math.floor(new Date(trade.completed_at).getTime() / 1000) : undefined,
    })])
  })
}

/** Posts a completed free-agency claim once. */
export function announceFreeAgency(db: Db, claimId: string): Promise<void | null> {
  return safely('free agency', async () => {
    const { data: claim } = await db.from('waiver_claims')
      .select('id, league_id, team_id, status, claimed_pokemon_name, dropped_pick_id, notes')
      .eq('id', claimId).maybeSingle()
    if (!claim || (claim.status !== 'completed' && claim.status !== 'approved')) return
    const ctx = await leagueContext(db, claim.league_id)
    if (!ctx || !enabled(ctx.s, 'freeAgency')) return
    if (!(await claimKey(db, ctx.s, `waiver:${claimId}`))) return
    const [{ data: team }, dropped] = await Promise.all([
      db.from('teams').select('name').eq('id', claim.team_id).maybeSingle(),
      claim.dropped_pick_id ? db.from('picks').select('pokemon_name').eq('id', claim.dropped_pick_id).maybeSingle() : Promise.resolve({ data: null }),
    ])
    await deliver(db, ctx.s, leagueHook(ctx.s), [freeAgencyPayload({
      teamName: team?.name ?? 'A team',
      // The dropped pick is deleted with the claim; the claim's notes keep its name.
      dropped: ((name?: string | null) => (name ? formatPokemonName(name) : null))(dropped.data?.pokemon_name ?? claim.notes?.match(/^Dropped (.+)$/)?.[1]),
      added: formatPokemonName(claim.claimed_pokemon_name),
    })])
  })
}

/** Commissioner button: one week's fixtures. */
export async function postWeeklyMatchups(db: Db, leagueId: string, week: number): Promise<{ ok: boolean; error?: string }> {
  const ctx = await leagueContext(db, leagueId)
  if (!ctx) return { ok: false, error: 'Connect a Discord webhook first.' }
  let matches: { id: string; home_team_id: string; away_team_id: string; scheduled_date: string | null }[]
  try {
    const source = await crossConferenceSource(db, ctx.league)
    const weekOf = (id: string) => db.from('matches').select('id, home_team_id, away_team_id, scheduled_date').eq('league_id', id).eq('week_number', week)
    const [own, cross] = await Promise.all([
      weekOf(leagueId).order('match_number'),
      source ? weekOf(source).like('notes', '%Cross-conference%').order('match_number') : null,
    ])
    if (own.error || cross?.error) throw new Error((own.error ?? cross?.error)?.message)
    matches = [...(own.data ?? []), ...(cross?.data ?? [])]
  } catch (err) {
    log.warn('weekly matchups unavailable', err)
    return { ok: false, error: 'Could not read the schedule. Please try again.' }
  }
  if (!matches.length) return { ok: false, error: `Week ${week} has no matches.` }
  const ids = [...new Set(matches.flatMap(m => [m.home_team_id, m.away_team_id]))]
  const { data: teams } = await db.from('teams').select('id, name').in('id', ids)
  const name = (id: string) => teams?.find(t => t.id === id)?.name ?? 'Team'
  const ok = await deliver(db, ctx.s, leagueHook(ctx.s), weeklyMatchupsPayloads({
    week,
    scheduleUrl: `${SITE}/league/${leagueId}/schedule`,
    fixtures: matches.map(m => ({
      home: name(m.home_team_id),
      away: name(m.away_team_id),
      scheduledUnix: m.scheduled_date ? Math.floor(new Date(m.scheduled_date).getTime() / 1000) : null,
      prepUrl: `${SITE}/league/${leagueId}/matchup/${m.id}`,
    })),
  }))
  return ok ? { ok } : { ok, error: 'Discord did not accept the post. See the delivery status.' }
}

/** 'record_game_diff_h2h' order from the completed matches. Throws on a failed read: never post a wrong order. */
async function rankByRecord(db: Db, league: { id: string; draft_id: string; league_type: string }, rows: { teamId: string; team: { name: string } }[]) {
  const source = await crossConferenceSource(db, league)
  const completed = (id: string) => db.from('matches')
    .select('id, home_team_id, away_team_id, status, winner_team_id, home_score, away_score, notes')
    .eq('league_id', id).eq('status', 'completed')
  const [own, cross] = await Promise.all([
    completed(league.id),
    source ? completed(source).like('notes', '%Cross-conference%') : null,
  ])
  if (own.error || cross?.error) throw new Error((own.error ?? cross?.error)?.message)
  const matches = [...(own.data ?? []), ...(cross?.data ?? [])].map(toStandingsMatch)
  const { data, error } = await db.from('match_games').select('match_id, winner_team_id').in('match_id', matches.map(m => m.id))
  if (error) throw new Error(error.message)
  return rankStandings(rows, matches, 'record_game_diff_h2h', toStandingsGames(data, null).games)
}

/** Commissioner button: standings table. */
export async function postStandings(db: Db, leagueId: string): Promise<{ ok: boolean; error?: string }> {
  const ctx = await leagueContext(db, leagueId)
  if (!ctx) return { ok: false, error: 'Connect a Discord webhook first.' }
  const { data: rows } = await db.from('standings')
    .select('team_id, wins, losses, points_for, points_against, rank')
    .eq('league_id', leagueId).order('rank', { ascending: true })
  if (!rows?.length) return { ok: false, error: 'No standings yet.' }
  const { data: teams, error: teamsError } = await db.from('teams').select('id, name').in('id', rows.map(r => r.team_id))
  if (teamsError || rows.some(r => !teams?.some(t => t.id === r.team_id))) return { ok: false, error: 'Could not load the team names. Try again.' }
  const name = (id: string) => teams?.find(t => t.id === id)?.name ?? 'Team'
  const table = rows.map(r => ({ ...r, diff: r.points_for - r.points_against }))
  if (readStandingsTiebreak(ctx.league.settings) === 'record_game_diff_h2h') {
    // The stored rank is always the points order; this league's order is computed, as on the league page.
    try {
      const ranked = await rankByRecord(db, ctx.league, rows.map(r => ({ teamId: r.team_id, team: { name: name(r.team_id) } })))
      table.splice(0, table.length, ...ranked.map(({ row, record }, i) => ({ ...rows.find(r => r.team_id === row.teamId)!, rank: i + 1, diff: record.gameDiff })))
    } catch (err) {
      log.warn('standings order unavailable', err)
      return { ok: false, error: 'Could not read the match results. Please try again.' }
    }
  }
  const ok = await deliver(db, ctx.s, leagueHook(ctx.s), [standingsPayload({
    title: `${ctx.league.name} standings`,
    rows: table.map((r, i) => ({
      rank: r.rank ?? i + 1,
      name: name(r.team_id),
      wins: r.wins,
      losses: r.losses,
      diff: r.diff,
    })),
  })])
  return ok ? { ok } : { ok, error: 'Discord did not accept the post. See the delivery status.' }
}

/**
 * Discord incoming-webhook posts (spec batch2-3 §2.2 / §2.3). Pure and
 * server-safe: URL validation, payload builders and a retrying sender.
 * Callers post server-side only and never send webhook URLs to the browser.
 */

import { quietStatus, type QuietHours } from '@/lib/draft-clock'

export const DISCORD_COLORS = {
  onTheClock: 15684432,
  pickMade: 5793266,
  skip: 15105570,
  paused: 9807270,
  trade: 3447003,
  weekly: 10181046,
  result: 5763719,
} as const

const USERNAME = 'DraftPokemon'
const LIMITS = { title: 256, description: 4096, fieldName: 256, fieldValue: 1024, footer: 2048, author: 256, fields: 25, total: 6000 }

// ---------------------------------------------------------------------------
// URL validation (SSRF guard)
// ---------------------------------------------------------------------------

const WEBHOOK_PATH = /^\/api\/webhooks\/(\d{17,20})\/([A-Za-z0-9_-]{20,})\/?$/
const HOSTS = new Set(['discord.com', 'discordapp.com'])

export function isDiscordSnowflake(id: string): boolean {
  return typeof id === 'string' && /^\d{17,20}$/.test(id)
}

export function validateDiscordWebhookUrl(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error })
  const input = typeof raw === 'string' ? raw.trim() : ''
  if (!input) return fail('Webhook URL is empty.')
  // No backslashes, percent-escapes, dot segments, whitespace or control chars: a real webhook URL has none.
  if (/[\\%\s\u0000-\u001f\u007f]/.test(input) || input.includes('..')) return fail('Webhook URL contains invalid characters.')
  let u: URL
  try {
    u = new URL(input)
  } catch {
    return fail('Webhook URL is not a valid URL.')
  }
  if (u.protocol !== 'https:') return fail('Webhook URL must use https.')
  if (u.username || u.password) return fail('Webhook URL must not contain credentials.')
  if (u.port !== '') return fail('Webhook URL must not set a port.')
  const host = u.hostname.toLowerCase()
  if (!HOSTS.has(host)) return fail('Webhook URL must be on discord.com.')
  const m = WEBHOOK_PATH.exec(u.pathname)
  if (!m) return fail('Webhook URL must look like https://discord.com/api/webhooks/<id>/<token>.')
  const keys = [...u.searchParams.keys()]
  if (keys.some((k) => k !== 'thread_id') || keys.length > 1) return fail('Webhook URL has unsupported query parameters.')
  const thread = u.searchParams.get('thread_id')
  if (thread !== null && !isDiscordSnowflake(thread)) return fail('thread_id must be a numeric Discord id.')
  return { ok: true, url: `https://${host}/api/webhooks/${m[1]}/${m[2]}${thread ? `?thread_id=${thread}` : ''}` }
}

/** Display form that keeps the host and at most the id's last 4 digits, never the token. */
export function maskWebhookUrl(url: string): string {
  const v = validateDiscordWebhookUrl(url)
  if (!v.ok) return '••••'
  const u = new URL(v.url)
  const id = u.pathname.split('/')[3]
  return `${u.hostname}/api/webhooks/…${id.slice(-4)}/••••`
}

// ---------------------------------------------------------------------------
// Text safety
// ---------------------------------------------------------------------------

/**
 * Makes a user-supplied string (coach, team or Pokemon name) inert: one line,
 * markdown escaped (brackets too, so it cannot form a masked link) and
 * @everyone / @here broken with a zero-width space.
 */
export function escapeDiscord(s: string | null | undefined): string {
  return String(s ?? '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[\\*_~|>`[\]]/g, '\\$&')
    .replace(/@(everyone|here)/gi, '@\u200B$1')
}

const neutralizeMentions = (s: string) => s.replace(/@(everyone|here)/gi, '@\u200B$1')

const clamp = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`)

/** Only https URLs go into a markdown link; parentheses are encoded so they cannot close it. */
function safeLinkUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim())
    if (u.protocol !== 'https:' || u.username || u.password) return null
    return u.href.replace(/\(/g, '%28').replace(/\)/g, '%29')
  } catch {
    return null
  }
}

const ts = (unix: number, style: 'R' | 'f' | 'F') => `<t:${Math.floor(unix)}:${style}>`
const hasUnix = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
const hasNum = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)

// ---------------------------------------------------------------------------
// Payload builders
// ---------------------------------------------------------------------------

export interface DiscordEmbedField { name: string; value: string; inline: boolean }
export interface DiscordEmbed {
  title?: string
  url?: string
  description?: string
  color: number
  author?: { name: string }
  thumbnail?: { url: string }
  footer?: { text: string }
  fields?: DiscordEmbedField[]
}
export interface DiscordPayload {
  username: string
  content?: string
  allowed_mentions: { parse: []; users?: string[] }
  embeds: DiscordEmbed[]
}

const field = (name: string, value: string, inline: boolean): DiscordEmbedField => ({
  name: clamp(name, LIMITS.fieldName),
  value: clamp(value, LIMITS.fieldValue),
  inline,
})

export function onTheClockPayload(input: {
  discordUserId?: string | null
  coachName: string
  round: number
  pick: number
  draftUrl: string
  deadlineUnix?: number | null
  timeLeftText?: string | null
  budgetLeft?: number | null
  rosterCount: number
  rosterMax: number
  leagueName?: string
  quiet: boolean
}): DiscordPayload {
  const name = escapeDiscord(input.coachName)
  const mention = !input.quiet && input.discordUserId && isDiscordSnowflake(input.discordUserId) ? input.discordUserId : null
  const time = input.timeLeftText ? escapeDiscord(input.timeLeftText) : null
  const lines: string[] = []
  if (hasUnix(input.deadlineUnix)) {
    const d = input.deadlineUnix
    lines.push(time ? `Time left: **${time}** (deadline ${ts(d, 'R')}, ${ts(d, 'f')})` : `Deadline ${ts(d, 'R')} (${ts(d, 'f')})`)
  } else if (time) {
    lines.push(`Time left: **${time}**`)
  }
  const roster = `Roster: **${input.rosterCount}/${input.rosterMax}**`
  lines.push(hasNum(input.budgetLeft) ? `Budget left: **${input.budgetLeft} pts** · ${roster}` : roster)
  const embed: DiscordEmbed = {
    title: clamp(`Round ${input.round} · Pick ${input.pick} — ${name}`, LIMITS.title),
    url: input.draftUrl,
    description: clamp(lines.join('\n'), LIMITS.description),
    color: DISCORD_COLORS.onTheClock,
  }
  if (input.leagueName) embed.footer = { text: clamp(escapeDiscord(input.leagueName), LIMITS.footer) }
  return mention
    ? { username: USERNAME, content: `<@${mention}> you're on the clock!`, allowed_mentions: { parse: [], users: [mention] }, embeds: [embed] }
    : { username: USERNAME, content: clamp(`**${name}** is on the clock!`, 2000), allowed_mentions: { parse: [] }, embeds: [embed] }
}

export function pickMadePayload(input: {
  coachName: string
  pokemonName: string
  spriteUrl?: string | null
  draftUrl: string
  cost?: number | null
  budgetLeft?: number | null
  rosterCount: number
  rosterMax: number
  next?: { discordUserId?: string | null; coachName: string; round: number; pick: number } | null
  quiet: boolean
}): DiscordPayload {
  const fields: DiscordEmbedField[] = []
  if (hasNum(input.cost)) fields.push(field('Cost', `${input.cost} pts`, true))
  if (hasNum(input.budgetLeft)) fields.push(field('Budget left', `${input.budgetLeft} pts`, true))
  fields.push(field('Roster', `${input.rosterCount}/${input.rosterMax}`, true))
  if (input.next) {
    const n = input.next
    // An embed mention never notifies; allowed_mentions stays parse: [] regardless.
    const who = !input.quiet && n.discordUserId && isDiscordSnowflake(n.discordUserId) ? `<@${n.discordUserId}>` : `**${escapeDiscord(n.coachName)}**`
    fields.push(field('Next up', `${who} · Round ${n.round} · Pick ${n.pick}`, false))
  }
  const embed: DiscordEmbed = {
    author: { name: clamp(`${escapeDiscord(input.coachName)} picked`, LIMITS.author) },
    title: clamp(escapeDiscord(input.pokemonName), LIMITS.title),
    url: input.draftUrl,
    fields,
    color: DISCORD_COLORS.pickMade,
  }
  if (input.spriteUrl) embed.thumbnail = { url: input.spriteUrl }
  return { username: USERNAME, allowed_mentions: { parse: [] }, embeds: [embed] }
}

/** `lines` may carry intended markdown; escape names in them with escapeDiscord before calling. */
export function tradePayload(input: { title: 'Trade approved' | 'Trade proposed'; lines: string[]; effectiveUnix?: number }): DiscordPayload {
  const embed: DiscordEmbed = {
    title: input.title,
    description: clamp(neutralizeMentions(input.lines.join('\n')), LIMITS.description),
    color: DISCORD_COLORS.trade,
  }
  if (hasUnix(input.effectiveUnix)) embed.fields = [field('Effective', ts(input.effectiveUnix, 'f'), true)]
  return { username: USERNAME, allowed_mentions: { parse: [] }, embeds: [embed] }
}

export function freeAgencyPayload(input: {
  teamName: string
  dropped?: string | null
  added: string
  cost?: number | null
  movesLeftText?: string | null
}): DiscordPayload {
  const added = `${escapeDiscord(input.added)}${hasNum(input.cost) ? ` (${input.cost} pts)` : ''}`
  const action = input.dropped ? `dropped ${escapeDiscord(input.dropped)} and picked up ${added}` : `picked up ${added}`
  const moves = input.movesLeftText ? ` FA moves left: ${escapeDiscord(input.movesLeftText)}.` : ''
  return {
    username: USERNAME,
    allowed_mentions: { parse: [] },
    embeds: [{ title: 'Free agency', description: clamp(`**${escapeDiscord(input.teamName)}** ${action}.${moves}`, LIMITS.description), color: DISCORD_COLORS.trade }],
  }
}

/** One payload per message; fixtures split so each embed has ≤ 25 fields and ≤ 6000 chars. No fixtures = []. */
export function weeklyMatchupsPayloads(input: {
  week: number
  scheduleUrl: string
  fixtures: { home: string; away: string; scheduledUnix?: number | null; prepUrl?: string | null }[]
}): DiscordPayload[] {
  const fields = input.fixtures.map((f) => {
    const when = hasUnix(f.scheduledUnix) ? `Scheduled ${ts(f.scheduledUnix, 'F')}` : 'Time not set'
    const prep = f.prepUrl ? safeLinkUrl(f.prepUrl) : null
    return field(`${escapeDiscord(f.home)} vs ${escapeDiscord(f.away)}`, prep ? `${when} · [Prep](${prep})` : when, false)
  })
  const chunks: DiscordEmbedField[][] = []
  let chars = 0
  for (const f of fields) {
    const size = f.name.length + f.value.length
    const last = chunks[chunks.length - 1]
    // 40 chars of headroom for the title, "(cont.)" included.
    if (!last || last.length >= LIMITS.fields || chars + size > LIMITS.total - 40) {
      chunks.push([f])
      chars = size
    } else {
      last.push(f)
      chars += size
    }
  }
  return chunks.map((chunk, i) => ({
    username: USERNAME,
    allowed_mentions: { parse: [] },
    embeds: [{ title: `Week ${input.week} matchups${i > 0 ? ' (cont.)' : ''}`, url: input.scheduleUrl, fields: chunk, color: DISCORD_COLORS.weekly }],
  }))
}

/** Discord's per-message cap on embeds. */
export const MAX_EMBEDS_PER_MESSAGE = 10

const embedChars = (e: DiscordEmbed) =>
  (e.title?.length ?? 0) + (e.description?.length ?? 0) + (e.footer?.text.length ?? 0) + (e.author?.name.length ?? 0)
  + (e.fields ?? []).reduce((n, f) => n + f.name.length + f.value.length, 0)

/**
 * Draft results: one embed per team (text roster with points, no sprites),
 * split into messages of at most 10 embeds and 6000 characters. The results
 * link sits in the first message's text: embeds sharing a url get merged by Discord.
 */
export function draftResultsPayloads(input: {
  draftName: string
  resultsUrl: string
  teams: { name: string; coach?: string | null; picks: { name: string; cost?: number | null }[]; spent?: number | null; budgetLeft?: number | null }[]
}): DiscordPayload[] {
  // Room for the largest single embed: title + footer, so one team always fits a message.
  const maxDescription = Math.min(LIMITS.description, LIMITS.total - LIMITS.title - 200)
  const embeds: DiscordEmbed[] = input.teams.map((t) => {
    const lines = t.picks.map((p, i) => `${i + 1}. ${escapeDiscord(p.name)}${hasNum(p.cost) ? ` (${p.cost})` : ''}`)
    const footer = [
      t.coach ? `Coach: ${escapeDiscord(t.coach)}` : null,
      hasNum(t.spent) ? `Spent ${t.spent} pts` : null,
      hasNum(t.budgetLeft) ? `${t.budgetLeft} left` : null,
      `${t.picks.length} Pokémon`,
    ].filter(Boolean).join(' · ')
    return {
      title: clamp(escapeDiscord(t.name), LIMITS.title),
      description: clamp(lines.join('\n') || 'No picks', maxDescription),
      footer: { text: clamp(footer, 200) },
      color: DISCORD_COLORS.result,
    }
  })
  const chunks: DiscordEmbed[][] = []
  let chars = 0
  for (const e of embeds) {
    const size = embedChars(e)
    const last = chunks[chunks.length - 1]
    if (!last || last.length >= MAX_EMBEDS_PER_MESSAGE || chars + size > LIMITS.total) {
      chunks.push([e])
      chars = size
    } else {
      last.push(e)
      chars += size
    }
  }
  const link = safeLinkUrl(input.resultsUrl)
  const header = clamp(`**Draft results: ${escapeDiscord(input.draftName)}**${link ? `\n${link}` : ''}`, 2000)
  return chunks.map((chunk, i) => ({
    username: USERNAME,
    ...(i === 0 ? { content: header } : {}),
    allowed_mentions: { parse: [] },
    embeds: chunk,
  }))
}

export function matchResultPayload(input: {
  week?: number | null
  homeName: string
  awayName: string
  homeScore: number
  awayScore: number
  replayUrls?: string[]
  vodUrls?: string[]
  topPerformer?: string | null
}): DiscordPayload {
  const links = (urls: string[] | undefined, label: string) => {
    const safe = (urls ?? []).map(safeLinkUrl).filter((u): u is string => !!u)
    return safe.map((u, i) => `[${safe.length > 1 ? `${label} ${i + 1}` : label}](${u})`)
  }
  const prefix = hasNum(input.week) ? `Week ${input.week} result` : 'Result'
  const embed: DiscordEmbed = {
    title: clamp(`${prefix}: ${escapeDiscord(input.homeName)} ${input.homeScore}–${input.awayScore} ${escapeDiscord(input.awayName)}`, LIMITS.title),
    color: DISCORD_COLORS.result,
  }
  const description = [...links(input.replayUrls, 'Replay'), ...links(input.vodUrls, 'VOD')]
  if (description.length) {
    // Drop whole links rather than cut one in half.
    while (description.join(' · ').length > LIMITS.description) description.pop()
    embed.description = description.join(' · ')
  }
  if (input.topPerformer) embed.fields = [field('Top performer', escapeDiscord(input.topPerformer), false)]
  return { username: USERNAME, allowed_mentions: { parse: [] }, embeds: [embed] }
}

export function standingsPayload(input: { title: string; rows: { rank: number; name: string; wins: number; losses: number; diff: number }[] }): DiscordPayload {
  // Inside a code block markdown is not parsed, so names are only made one-line,
  // backtick-free (cannot close the block) and mention-safe.
  const cell = (s: string, w: number) => {
    const t = neutralizeMentions(String(s).replace(/[\r\n]+/g, ' ').replace(/`/g, "'"))
    return (t.length > w ? `${t.slice(0, w - 1)}…` : t).padEnd(w)
  }
  const line = (rank: string, name: string, wl: string, diff: string) => `${rank.padStart(3)}  ${cell(name, 18)} ${wl.padEnd(7)} ${diff.padStart(5)}`
  const open = '```\n'
  const close = '```'
  const more = '…\n'
  let body = `${line('#', 'Coach', 'W-L', 'Diff')}\n`
  for (let i = 0; i < input.rows.length; i++) {
    const r = input.rows[i]
    const row = `${line(String(r.rank), r.name, `${r.wins}-${r.losses}`, r.diff > 0 ? `+${r.diff}` : String(r.diff))}\n`
    const room = LIMITS.description - open.length - close.length - (i < input.rows.length - 1 ? more.length : 0)
    if (body.length + row.length > room) {
      body += more
      break
    }
    body += row
  }
  return {
    username: USERNAME,
    allowed_mentions: { parse: [] },
    embeds: [{ title: clamp(escapeDiscord(input.title), LIMITS.title), description: `${open}${body}${close}`, color: DISCORD_COLORS.weekly }],
  }
}

// ---------------------------------------------------------------------------
// Quiet hours
// ---------------------------------------------------------------------------

/** True while `now` is inside the league's quiet window (crosses midnight fine). Invalid zone or window = false. */
export function quietHoursActive(now: Date, quiet: { start: string; end: string; timeZone: string } | null | undefined): boolean {
  return quietStatus(now, quiet as QuietHours | null | undefined).isQuiet
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

export interface SendDiscordOptions {
  fetchImpl?: typeof fetch
  maxAttempts?: number
  timeoutMs?: number
  maxRetryAfterMs?: number
  sleep?: (ms: number) => Promise<void>
}

export interface SendDiscordResult { ok: boolean; status?: number; error?: string; attempts: number }

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const SERVER_RETRY_MS = 1000

async function retryAfterMs(res: Response): Promise<number | null> {
  try {
    const body = (await res.json()) as { retry_after?: unknown }
    const s = Number(body?.retry_after)
    if (Number.isFinite(s) && s >= 0) return s * 1000
  } catch {
    // fall through to the header
  }
  const h = Number(res.headers.get('retry-after'))
  return Number.isFinite(h) && h >= 0 ? h * 1000 : null
}

/**
 * POSTs a payload to a Discord webhook. Never throws and never follows a
 * redirect. Retries a 429 when retry_after ≤ maxRetryAfterMs, and a 5xx or
 * network error once, all within maxAttempts. Errors never include the URL.
 */
export async function sendDiscordWebhook(url: string, payload: object, opts: SendDiscordOptions = {}): Promise<SendDiscordResult> {
  const v = validateDiscordWebhookUrl(url)
  if (!v.ok) return { ok: false, error: v.error, attempts: 0 }
  const doFetch = opts.fetchImpl ?? fetch
  const sleep = opts.sleep ?? defaultSleep
  const maxAttempts = Math.max(1, opts.maxAttempts ?? 3)
  const timeoutMs = opts.timeoutMs ?? 5000
  const maxRetryAfterMs = opts.maxRetryAfterMs ?? 5000
  let body: string
  try {
    body = JSON.stringify(payload)
  } catch {
    return { ok: false, error: 'Payload is not serialisable.', attempts: 0 }
  }
  let serverRetried = false
  let last: SendDiscordResult = { ok: false, error: 'Not sent.', attempts: 0 }
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let res: Response
    try {
      res = await doFetch(v.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        redirect: 'manual',
        signal: controller.signal,
      })
    } catch {
      const timedOut = controller.signal.aborted
      last = { ok: false, error: timedOut ? 'Discord did not respond in time.' : 'Network error reaching Discord.', attempts: attempt }
      if (!timedOut && !serverRetried && attempt < maxAttempts) {
        serverRetried = true
        await sleep(SERVER_RETRY_MS)
        continue
      }
      return last
    } finally {
      clearTimeout(timer)
    }
    if (res.status >= 200 && res.status < 300) return { ok: true, status: res.status, attempts: attempt }
    if (res.status === 429) {
      const wait = await retryAfterMs(res)
      last = { ok: false, status: 429, error: 'Rate limited by Discord.', attempts: attempt }
      if (wait === null || wait > maxRetryAfterMs || attempt >= maxAttempts) return last
      await sleep(wait)
      continue
    }
    if (res.status >= 500) {
      last = { ok: false, status: res.status, error: `Discord returned ${res.status}.`, attempts: attempt }
      if (serverRetried || attempt >= maxAttempts) return last
      serverRetried = true
      await sleep(SERVER_RETRY_MS)
      continue
    }
    // 3xx (redirect: 'manual', or an opaque redirect with status 0) and 4xx are final.
    return { ok: false, status: res.status, error: `Discord returned ${res.status}.`, attempts: attempt }
  }
  return last
}

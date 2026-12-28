import { describe, it, expect, vi } from 'vitest'
import {
  validateDiscordWebhookUrl,
  maskWebhookUrl,
  isDiscordSnowflake,
  escapeDiscord,
  onTheClockPayload,
  pickMadePayload,
  tradePayload,
  freeAgencyPayload,
  weeklyMatchupsPayloads,
  matchResultPayload,
  standingsPayload,
  quietHoursActive,
  sendDiscordWebhook,
} from '@/lib/discord-webhook'

const ID = '123456789012345678'
const TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEF_-1234'
const GOOD = `https://discord.com/api/webhooks/${ID}/${TOKEN}`
const USER = '234567890123456789'

describe('validateDiscordWebhookUrl', () => {
  it.each([
    [GOOD, GOOD],
    [`  ${GOOD}  `, GOOD],
    [`${GOOD}/`, GOOD],
    [`https://discordapp.com/api/webhooks/${ID}/${TOKEN}`, `https://discordapp.com/api/webhooks/${ID}/${TOKEN}`],
    [`https://DISCORD.com/api/webhooks/${ID}/${TOKEN}`, GOOD],
    [`https://discord.com:443/api/webhooks/${ID}/${TOKEN}`, GOOD],
    [`${GOOD}#frag`, GOOD],
    [`${GOOD}?thread_id=${USER}`, `${GOOD}?thread_id=${USER}`],
  ])('accepts %s', (raw, url) => {
    expect(validateDiscordWebhookUrl(raw)).toEqual({ ok: true, url })
  })

  it.each([
    '',
    '   ',
    `http://discord.com/api/webhooks/${ID}/${TOKEN}`,
    `https://x@discord.com/api/webhooks/${ID}/${TOKEN}`,
    `https://x:y@discord.com/api/webhooks/${ID}/${TOKEN}`,
    `https://162.159.135.232/api/webhooks/${ID}/${TOKEN}`,
    `https://[::1]/api/webhooks/${ID}/${TOKEN}`,
    `https://localhost/api/webhooks/${ID}/${TOKEN}`,
    `https://ptb.discord.com/api/webhooks/${ID}/${TOKEN}`,
    `https://canary.discord.com/api/webhooks/${ID}/${TOKEN}`,
    `https://discord.com.evil.com/api/webhooks/${ID}/${TOKEN}`,
    `https://evil.com/discord.com/api/webhooks/${ID}/${TOKEN}`,
    `https://discord.com./api/webhooks/${ID}/${TOKEN}`,
    `https://discord.com/api/v10/users/${ID}/${TOKEN}`,
    `https://discord.com/api/webhooks/${ID}`,
    `https://discord.com/api/webhooks/123/${TOKEN}`,
    `https://discord.com/api/webhooks/${ID}/short`,
    `https://discord.com/api/webhooks/${ID}/${TOKEN}/slack`,
    `https://evil.com\\@discord.com/api/webhooks/${ID}/${TOKEN}`,
    `https://discord.com\\api\\webhooks\\${ID}\\${TOKEN}`,
    `https://discord.com/api/webhooks/%2e%2e/%2e%2e/${ID}/${TOKEN}`,
    `https://discord.com/x/../api/webhooks/${ID}/${TOKEN}`,
    `https://discord.com:8443/api/webhooks/${ID}/${TOKEN}`,
    `${GOOD}?wait=true`,
    `${GOOD}?thread_id=abc`,
    `${GOOD}?thread_id=${USER}&thread_id=${USER}`,
    `javascript:alert(1)//discord.com/api/webhooks/${ID}/${TOKEN}`,
    'not a url',
  ])('rejects %s', (raw) => {
    const r = validateDiscordWebhookUrl(raw)
    expect(r.ok).toBe(false)
  })
})

describe('maskWebhookUrl / isDiscordSnowflake', () => {
  it('keeps host and last 4 id digits, hides the token', () => {
    const masked = maskWebhookUrl(GOOD)
    expect(masked).toBe('discord.com/api/webhooks/…5678/••••')
    expect(masked).not.toContain(TOKEN)
    expect(masked).not.toContain(ID)
    expect(maskWebhookUrl('https://evil.com/x')).toBe('••••')
  })

  it('checks snowflakes', () => {
    expect(isDiscordSnowflake(ID)).toBe(true)
    expect(isDiscordSnowflake('12345678901234567')).toBe(true)
    expect(isDiscordSnowflake('1234567890123456')).toBe(false)
    expect(isDiscordSnowflake('123456789012345678901')).toBe(false)
    expect(isDiscordSnowflake('12345678901234567a')).toBe(false)
    expect(isDiscordSnowflake('')).toBe(false)
  })
})

describe('escapeDiscord', () => {
  it('neutralizes @everyone/@here and escapes markdown', () => {
    expect(escapeDiscord('@everyone **bold** @here')).toBe('@\u200Beveryone \\*\\*bold\\*\\* @\u200Bhere')
    expect(escapeDiscord('a_b~c|d>e`f\\g[h](i)')).toBe('a\\_b\\~c\\|d\\>e\\`f\\\\g\\[h\\](i)')
    expect(escapeDiscord('line1\nline2')).toBe('line1 line2')
  })
})

describe('onTheClockPayload', () => {
  const base = {
    coachName: 'Coach Luna',
    round: 3,
    pick: 19,
    draftUrl: 'https://draftpokemon.com/draft/abc',
    deadlineUnix: 1798450000,
    timeLeftText: '5h 42m',
    budgetLeft: 64,
    rosterCount: 4,
    rosterMax: 10,
    leagueName: 'League name · Season 3',
  }
  const embed = {
    title: 'Round 3 · Pick 19 — Coach Luna',
    url: 'https://draftpokemon.com/draft/abc',
    description: 'Time left: **5h 42m** (deadline <t:1798450000:R>, <t:1798450000:f>)\nBudget left: **64 pts** · Roster: **4/10**',
    color: 15684432,
    footer: { text: 'League name · Season 3' },
  }

  it('mentions a mapped coach', () => {
    expect(onTheClockPayload({ ...base, discordUserId: ID, quiet: false })).toEqual({
      username: 'DraftPokemon',
      content: `<@${ID}> you're on the clock!`,
      allowed_mentions: { parse: [], users: [ID] },
      embeds: [embed],
    })
  })

  it('uses the bold name for an unmapped coach', () => {
    expect(onTheClockPayload({ ...base, discordUserId: null, quiet: false })).toEqual({
      username: 'DraftPokemon',
      content: '**Coach Luna** is on the clock!',
      allowed_mentions: { parse: [] },
      embeds: [embed],
    })
  })

  it('does not ping in quiet hours or with an invalid id', () => {
    for (const p of [
      onTheClockPayload({ ...base, discordUserId: ID, quiet: true }),
      onTheClockPayload({ ...base, discordUserId: '<@everyone>', quiet: false }),
    ]) {
      expect(p.content).toBe('**Coach Luna** is on the clock!')
      expect(p.allowed_mentions).toEqual({ parse: [] })
    }
  })

  it('drops budget for tiered drafts and handles no deadline', () => {
    const p = onTheClockPayload({ ...base, deadlineUnix: null, timeLeftText: null, budgetLeft: null, quiet: false, leagueName: undefined })
    expect(p.embeds[0].description).toBe('Roster: **4/10**')
    expect(p.embeds[0].footer).toBeUndefined()
  })

  it('sanitizes a hostile coach name and clamps the title', () => {
    const p = onTheClockPayload({ ...base, coachName: '@everyone **x**', quiet: false })
    expect(p.content).toBe('**@\u200Beveryone \\*\\*x\\*\\*** is on the clock!')
    expect(p.content).not.toMatch(/@everyone/)
    const long = onTheClockPayload({ ...base, coachName: 'x'.repeat(400), quiet: false })
    expect(long.embeds[0].title!.length).toBe(256)
    expect(long.embeds[0].title!.endsWith('…')).toBe(true)
  })
})

describe('pickMadePayload', () => {
  it('builds the spec shape with a Next up mention but no notify', () => {
    expect(
      pickMadePayload({
        coachName: 'Coach Luna',
        pokemonName: 'Garchomp',
        spriteUrl: 'https://draftpokemon.com/sprites/garchomp.png',
        draftUrl: 'https://draftpokemon.com/draft/abc',
        cost: 18,
        budgetLeft: 46,
        rosterCount: 5,
        rosterMax: 10,
        next: { discordUserId: USER, coachName: 'Kai', round: 3, pick: 20 },
        quiet: false,
      }),
    ).toEqual({
      username: 'DraftPokemon',
      allowed_mentions: { parse: [] },
      embeds: [
        {
          author: { name: 'Coach Luna picked' },
          title: 'Garchomp',
          url: 'https://draftpokemon.com/draft/abc',
          thumbnail: { url: 'https://draftpokemon.com/sprites/garchomp.png' },
          fields: [
            { name: 'Cost', value: '18 pts', inline: true },
            { name: 'Budget left', value: '46 pts', inline: true },
            { name: 'Roster', value: '5/10', inline: true },
            { name: 'Next up', value: `<@${USER}> · Round 3 · Pick 20`, inline: false },
          ],
          color: 5793266,
        },
      ],
    })
  })

  it('omits cost and budget when null and uses the name when quiet', () => {
    const p = pickMadePayload({
      coachName: 'Luna',
      pokemonName: 'Garchomp',
      draftUrl: 'https://draftpokemon.com/draft/abc',
      cost: null,
      budgetLeft: null,
      rosterCount: 5,
      rosterMax: 10,
      next: { discordUserId: USER, coachName: 'Kai_1', round: 3, pick: 20 },
      quiet: true,
    })
    expect(p.embeds[0].fields).toEqual([
      { name: 'Roster', value: '5/10', inline: true },
      { name: 'Next up', value: '**Kai\\_1** · Round 3 · Pick 20', inline: false },
    ])
    expect(p.embeds[0].thumbnail).toBeUndefined()
    expect(p.allowed_mentions).toEqual({ parse: [] })
  })
})

describe('trade / free agency', () => {
  it('trade', () => {
    expect(tradePayload({ title: 'Trade approved', lines: ['**Luna** sends Garchomp (18) → **Kai**', '@everyone'], effectiveUnix: 1798600000 })).toEqual({
      username: 'DraftPokemon',
      allowed_mentions: { parse: [] },
      embeds: [
        {
          title: 'Trade approved',
          description: '**Luna** sends Garchomp (18) → **Kai**\n@\u200Beveryone',
          fields: [{ name: 'Effective', value: '<t:1798600000:f>', inline: true }],
          color: 3447003,
        },
      ],
    })
  })

  it('free agency', () => {
    expect(freeAgencyPayload({ teamName: 'Kai', dropped: 'Talonflame', added: 'Sinistcha', cost: 9, movesLeftText: '3/5' }).embeds[0]).toEqual({
      title: 'Free agency',
      description: '**Kai** dropped Talonflame and picked up Sinistcha (9 pts). FA moves left: 3/5.',
      color: 3447003,
    })
    expect(freeAgencyPayload({ teamName: 'Kai', added: 'Sinistcha' }).embeds[0].description).toBe('**Kai** picked up Sinistcha.')
  })
})

describe('weeklyMatchupsPayloads', () => {
  it('builds fields per fixture', () => {
    expect(
      weeklyMatchupsPayloads({
        week: 4,
        scheduleUrl: 'https://draftpokemon.com/league/L/schedule',
        fixtures: [
          { home: 'Luna', away: 'Kai', scheduledUnix: 1798700000, prepUrl: 'https://draftpokemon.com/league/L/matchup/M' },
          { home: 'Ari', away: 'Sol' },
        ],
      }),
    ).toEqual([
      {
        username: 'DraftPokemon',
        allowed_mentions: { parse: [] },
        embeds: [
          {
            title: 'Week 4 matchups',
            url: 'https://draftpokemon.com/league/L/schedule',
            fields: [
              { name: 'Luna vs Kai', value: 'Scheduled <t:1798700000:F> · [Prep](https://draftpokemon.com/league/L/matchup/M)', inline: false },
              { name: 'Ari vs Sol', value: 'Time not set', inline: false },
            ],
            color: 10181046,
          },
        ],
      },
    ])
  })

  it('splits 26 fixtures into 2 payloads', () => {
    const fixtures = Array.from({ length: 26 }, (_, i) => ({ home: `H${i}`, away: `A${i}` }))
    const out = weeklyMatchupsPayloads({ week: 1, scheduleUrl: 'https://draftpokemon.com/s', fixtures })
    expect(out).toHaveLength(2)
    expect(out[0].embeds[0].fields).toHaveLength(25)
    expect(out[1].embeds[0].fields).toHaveLength(1)
    expect(out[1].embeds[0].title).toBe('Week 1 matchups (cont.)')
  })

  it('splits on the 6000 char total and returns [] for no fixtures', () => {
    const fixtures = Array.from({ length: 10 }, () => ({ home: 'x'.repeat(200), away: 'y'.repeat(200), prepUrl: `https://draftpokemon.com/${'p'.repeat(1000)}` }))
    const out = weeklyMatchupsPayloads({ week: 2, scheduleUrl: 'https://draftpokemon.com/s', fixtures })
    expect(out.length).toBeGreaterThan(1)
    for (const p of out) {
      const e = p.embeds[0]
      const total = e.title!.length + e.fields!.reduce((n, f) => n + f.name.length + f.value.length, 0)
      expect(total).toBeLessThanOrEqual(6000)
      for (const f of e.fields!) {
        expect(f.name.length).toBeLessThanOrEqual(256)
        expect(f.value.length).toBeLessThanOrEqual(1024)
      }
    }
    expect(weeklyMatchupsPayloads({ week: 2, scheduleUrl: 'x', fixtures: [] })).toEqual([])
  })
})

describe('matchResultPayload', () => {
  it('builds the spec shape and drops non-https links', () => {
    expect(
      matchResultPayload({
        week: 4,
        homeName: 'Luna',
        awayName: 'Kai',
        homeScore: 3,
        awayScore: 1,
        replayUrls: ['https://replay.pokemonshowdown.com/gen9-1', 'javascript:alert(1)'],
        vodUrls: ['https://youtu.be/vid?t=1122'],
        topPerformer: 'Garchomp — 3 KO (2 direct, 1 passive)',
      }),
    ).toEqual({
      username: 'DraftPokemon',
      allowed_mentions: { parse: [] },
      embeds: [
        {
          title: 'Week 4 result: Luna 3–1 Kai',
          description: '[Replay](https://replay.pokemonshowdown.com/gen9-1) · [VOD](https://youtu.be/vid?t=1122)',
          fields: [{ name: 'Top performer', value: 'Garchomp — 3 KO (2 direct, 1 passive)', inline: false }],
          color: 5763719,
        },
      ],
    })
  })

  it('numbers multiple replays and encodes parentheses', () => {
    const p = matchResultPayload({ homeName: 'A', awayName: 'B', homeScore: 2, awayScore: 0, replayUrls: ['https://r.com/1', 'https://r.com/a)(b'] })
    expect(p.embeds[0].title).toBe('Result: A 2–0 B')
    expect(p.embeds[0].description).toBe('[Replay 1](https://r.com/1) · [Replay 2](https://r.com/a%29%28b)')
    expect(p.embeds[0].fields).toBeUndefined()
  })
})

describe('standingsPayload', () => {
  it('renders a code block table', () => {
    const p = standingsPayload({ title: 'Standings', rows: [{ rank: 1, name: 'Luna', wins: 5, losses: 1, diff: 9 }, { rank: 2, name: 'K`ai', wins: 4, losses: 2, diff: -3 }] })
    expect(p.embeds[0].description).toBe(
      '```\n' + '  #  Coach              W-L      Diff\n' + '  1  Luna               5-1        +9\n' + "  2  K'ai               4-2        -3\n" + '```',
    )
    expect(p.allowed_mentions).toEqual({ parse: [] })
  })

  it('caps at 4096 chars with an ellipsis', () => {
    const rows = Array.from({ length: 500 }, (_, i) => ({ rank: i + 1, name: `Coach ${i}`, wins: 1, losses: 1, diff: 0 }))
    const d = standingsPayload({ title: 'S', rows }).embeds[0].description!
    expect(d.length).toBeLessThanOrEqual(4096)
    expect(d.endsWith('…\n```')).toBe(true)
  })
})

describe('quietHoursActive', () => {
  const q = { start: '22:00', end: '08:00', timeZone: 'Europe/London' }
  it('crosses midnight in Europe/London (BST and GMT)', () => {
    expect(quietHoursActive(new Date('2026-07-01T21:30:00Z'), q)).toBe(true) // 22:30 BST
    expect(quietHoursActive(new Date('2026-07-02T06:30:00Z'), q)).toBe(true) // 07:30 BST
    expect(quietHoursActive(new Date('2026-07-02T07:30:00Z'), q)).toBe(false) // 08:30 BST
    expect(quietHoursActive(new Date('2026-12-27T21:30:00Z'), q)).toBe(false) // 21:30 GMT
    expect(quietHoursActive(new Date('2026-12-27T23:59:00Z'), q)).toBe(true)
  })
  it('is false for an invalid zone or no window', () => {
    expect(quietHoursActive(new Date('2026-07-01T23:00:00Z'), { ...q, timeZone: 'Mars/Olympus' })).toBe(false)
    expect(quietHoursActive(new Date(), null)).toBe(false)
  })
})

describe('sendDiscordWebhook', () => {
  const res = (status: number, body?: unknown, headers?: Record<string, string>) =>
    new Response(body === undefined ? null : JSON.stringify(body), { status, headers })
  const noSleep = () => vi.fn(async (_ms: number) => {})

  it('204 is ok and posts JSON without following redirects', async () => {
    const fetchImpl = vi.fn(async () => res(204))
    const r = await sendDiscordWebhook(GOOD, { content: 'hi' }, { fetchImpl: fetchImpl as unknown as typeof fetch })
    expect(r).toEqual({ ok: true, status: 204, attempts: 1 })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(GOOD)
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual', body: '{"content":"hi"}' })
  })

  it('429 then 204 honours retry_after', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(res(429, { retry_after: 1.5 })).mockResolvedValueOnce(res(204))
    const sleep = noSleep()
    const r = await sendDiscordWebhook(GOOD, {}, { fetchImpl, sleep })
    expect(r).toEqual({ ok: true, status: 204, attempts: 2 })
    expect(sleep).toHaveBeenCalledWith(1500)
  })

  it('reads Retry-After header when the body has none', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(res(429, undefined, { 'Retry-After': '2' })).mockResolvedValueOnce(res(204))
    const sleep = noSleep()
    expect((await sendDiscordWebhook(GOOD, {}, { fetchImpl, sleep })).ok).toBe(true)
    expect(sleep).toHaveBeenCalledWith(2000)
  })

  it('gives up on a huge retry_after without waiting', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(res(429, { retry_after: 600 }))
    const sleep = noSleep()
    const r = await sendDiscordWebhook(GOOD, {}, { fetchImpl, sleep })
    expect(r).toMatchObject({ ok: false, status: 429, attempts: 1 })
    expect(sleep).not.toHaveBeenCalled()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('302 is a failure and not followed', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(res(302, undefined, { Location: 'http://169.254.169.254/' }))
    const r = await sendDiscordWebhook(GOOD, {}, { fetchImpl, sleep: noSleep() })
    expect(r).toMatchObject({ ok: false, status: 302, attempts: 1 })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('retries a 5xx once', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(res(502))
    const r = await sendDiscordWebhook(GOOD, {}, { fetchImpl, sleep: noSleep() })
    expect(r).toMatchObject({ ok: false, status: 502, attempts: 2 })
  })

  it('network error returns ok:false without throwing', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError('fetch failed'))
    const r = await sendDiscordWebhook(GOOD, {}, { fetchImpl, sleep: noSleep() })
    expect(r.ok).toBe(false)
    expect(r.error).not.toContain(TOKEN)
  })

  it('invalid URL never calls fetch', async () => {
    const fetchImpl = vi.fn()
    const r = await sendDiscordWebhook('https://evil.com/api/webhooks/1/2', {}, { fetchImpl })
    expect(r).toMatchObject({ ok: false, attempts: 0 })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('timeout aborts the request', async () => {
    const fetchImpl = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        }),
    )
    const r = await sendDiscordWebhook(GOOD, {}, { fetchImpl: fetchImpl as unknown as typeof fetch, timeoutMs: 10, sleep: noSleep() })
    expect(r).toMatchObject({ ok: false, attempts: 1, error: 'Discord did not respond in time.' })
  })
})

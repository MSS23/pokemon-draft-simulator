import { test, expect, type Page } from '@playwright/test'
import { cheapestFirst, deleteDraftFromDashboard, dismissOverlays, printErrors, signInPlayers } from './helpers'

/**
 * Private Realtime channels must outlive the Clerk token they joined with.
 * 2 accounts sit in an auction room (it has every private topic: draft:, chat:,
 * auction-live: and wishlist_) for 2.5 token lifetimes while the spec reads every
 * WebSocket frame. No topic may be closed by the server and no "Token has
 * expired" message may arrive. Then one player nominates, the other bids and
 * the pick must reach both screens without a reload.
 * Tokens are only decoded for iat / exp; they are never printed.
 * Local run: docs/LOCAL_E2E.md. Summary line:
 *   [realtime] closes=<n> expired=<n> waited=<s>s
 */

const SECRET = process.env.E2E_CLERK_SECRET_KEY ?? ''
const MAX_WAIT_S = 6 * 60

test.skip(!SECRET, 'E2E_CLERK_SECRET_KEY not set')
test.skip(!!SECRET && !SECRET.startsWith('sk_test_'), 'E2E_CLERK_SECRET_KEY must be a Clerk development key (sk_test_)')
test.setTimeout(8 * 60_000)

type Frames = {
  /** private topics this page joined, short form ("draft", "chat", "auction-live") */
  joined: Set<string>
  /** server closed a topic the page had not left */
  closes: string[]
  expired: string[]
  /** seconds each pushed or joined token still had to live when the next one was sent */
  refreshMargins: number[]
  lifetime: number
  firstJoinAt: number
  pickEvents: number
}

/** Reads Phoenix frames (object or array form) on every WebSocket the page opens. */
function watchRealtime(page: Page, label: string): Frames {
  const f: Frames = { joined: new Set(), closes: [], expired: [], refreshMargins: [], lifetime: 0, firstJoinAt: 0, pickEvents: 0 }
  const leaving = new Map<string, number>()
  let tokenExp = 0
  const parse = (raw: string | Buffer) => {
    try {
      const m = JSON.parse(String(raw))
      return Array.isArray(m) ? { topic: String(m[2]), event: String(m[3]), payload: m[4] } : { topic: String(m.topic), event: String(m.event), payload: m.payload }
    } catch { return null }
  }
  const short = (topic: string) => topic.replace(/^realtime:/, '').replace(/[:_][0-9a-f-]{36}$/, '')
  const sawToken = (token: unknown) => {
    if (typeof token !== 'string' || token.split('.').length !== 3) return
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()) as { iat?: number; exp?: number }
    if (!claims.exp || !claims.iat || claims.exp === tokenExp) return
    if (tokenExp) f.refreshMargins.push(Math.round(tokenExp - Date.now() / 1000))
    tokenExp = claims.exp
    f.lifetime = claims.exp - claims.iat
  }
  page.on('websocket', (ws) => {
    if (!ws.url().includes('/realtime/')) return
    ws.on('framesent', ({ payload }) => {
      const m = parse(payload)
      if (!m) return
      if (m.event === 'phx_join' && m.payload?.config?.private) {
        f.joined.add(short(m.topic))
        f.firstJoinAt ||= Date.now()
        sawToken(m.payload.access_token)
      }
      if (m.event === 'access_token') sawToken(m.payload?.access_token)
      if (m.event === 'phx_leave') leaving.set(m.topic, (leaving.get(m.topic) ?? 0) + 1)
    })
    ws.on('framereceived', ({ payload }) => {
      const m = parse(payload)
      if (!m) return
      const text = JSON.stringify(m.payload ?? '')
      if (/token has expired/i.test(text)) f.expired.push(`${label} ${short(m.topic)}`)
      if (m.event === 'phx_close') {
        // A close that answers the page's own phx_leave is not a server close.
        const n = leaving.get(m.topic) ?? 0
        if (n > 0) leaving.set(m.topic, n - 1)
        else f.closes.push(`${label} ${short(m.topic)}`)
      }
      if (m.event === 'postgres_changes' && m.payload?.data?.table === 'picks') f.pickEvents++
    })
  })
  return f
}

test('private Realtime channels stay joined past the Clerk token lifetime', async ({ browser }) => {
  const { pages, errors } = await signInPlayers(browser, 2, SECRET)
  const [host, guest] = pages
  const frames = pages.map((p, i) => watchRealtime(p, `p${i + 1}`))

  const created = await host.evaluate(async () => {
    const res = await fetch('/api/draft/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'E2E realtime token',
        hostName: 'E2E P1',
        teamName: 'Team P1',
        settings: { maxTeams: 2, draftType: 'auction', timeLimit: 0, pokemonPerTeam: 2, budgetPerTeam: 100, formatId: 'vgc-reg-md', scoringSystem: 'budget' },
        isPublic: false,
      }),
    })
    return { status: res.status, body: await res.json().catch(() => ({})) }
  })
  expect(created.status, `create draft: ${JSON.stringify(created.body)}`).toBe(200)
  const code: string = created.body.roomCode
  let createdCode: string | null = code

  try {
    await host.goto(`/draft/${code.toLowerCase()}?userName=E2E%20P1&teamName=Team%20P1&isHost=true`)
    await expect(host.getByRole('heading', { name: code })).toBeVisible({ timeout: 30_000 })
    await guest.goto('/join-draft')
    await guest.getByLabel('Room code').fill(code)
    await guest.getByRole('button', { name: /find room/i }).click()
    await guest.locator('#teamName').fill('Team P2')
    await expect(guest.locator('#userName')).not.toHaveValue('', { timeout: 15_000 })
    await guest.getByRole('button', { name: 'Join Draft' }).click()
    await expect(guest.getByText(/host starts the draft/i)).toBeVisible({ timeout: 30_000 })
    await expect(host.getByText('Team P2').first()).toBeVisible({ timeout: 20_000 })
    await host.getByRole('button', { name: /Start Draft/i }).click()

    // All three private topics are joined on both screens before the wait starts.
    for (const [i, f] of frames.entries()) {
      await expect.poll(() => ['auction-live', 'chat', 'draft'].filter((t) => !f.joined.has(t)).join(','), { timeout: 60_000, message: `p${i + 1} private topics not joined yet` }).toBe('')
    }
    console.log(`[topics] private topics joined: ${frames.map((f, i) => `p${i + 1} ${[...f.joined].sort().join(', ')}`).join(' ; ')}`)
    const lifetime = Math.max(...frames.map((f) => f.lifetime))
    expect(lifetime, 'token lifetime read from the join payload').toBeGreaterThan(0)
    const waitS = Math.ceil(lifetime * 2.5)
    expect(waitS, `2.5 token lifetimes (${lifetime}s each) fit in this spec`).toBeLessThanOrEqual(MAX_WAIT_S)
    const start = Math.max(...frames.map((f) => f.firstJoinAt))
    console.log(`[token] lifetime=${lifetime}s; waiting ${waitS}s with both rooms open`)
    while (Date.now() - start < waitS * 1000) {
      for (const p of pages) await dismissOverlays(p)
      await host.waitForTimeout(5_000)
    }
    const waited = Math.round((Date.now() - start) / 1000)

    const closes = frames.flatMap((f) => f.closes)
    const expired = frames.flatMap((f) => f.expired)
    for (const [i, f] of frames.entries()) {
      console.log(`[refresh] p${i + 1} sent ${f.refreshMargins.length} new tokens; seconds left on the old one each time: ${f.refreshMargins.join(', ') || 'none'}`)
    }
    for (const c of closes) console.log(`[close] ${c}`)
    for (const e of expired) console.log(`[expired] ${e}`)
    console.log(`[realtime] closes=${closes.length} expired=${expired.length} waited=${waited}s`)
    expect(closes, 'topics closed by the server').toEqual([])
    expect(expired, '"Token has expired" messages').toEqual([])
    for (const [i, f] of frames.entries()) {
      expect(f.refreshMargins.length, `p${i + 1} sent a new token at least twice`).toBeGreaterThanOrEqual(2)
      expect(Math.min(...f.refreshMargins), `p${i + 1} always sent the new token before the old one expired`).toBeGreaterThan(0)
    }

    // A pick after the wait: nominate (auction-live topic), bid, resolve (draft topic).
    let nominator = -1
    await expect.poll(async () => {
      for (const p of pages) await dismissOverlays(p)
      const on = await Promise.all(pages.map((p) => p.getByText('Your Turn to Nominate!').isVisible().catch(() => false)))
      nominator = on.indexOf(true)
      return on.filter(Boolean).length
    }, { timeout: 60_000, intervals: [1000], message: 'exactly one player is asked to nominate' }).toBe(1)
    const nom = pages[nominator]
    const other = pages[1 - nominator]
    await cheapestFirst(nom)
    const card = nom.locator('[role="article"][aria-label]:not([aria-label*="drafted"])').first()
    const name = ((await card.getAttribute('aria-label')) ?? '').split(',')[0]
    await card.click()
    const startBtn = nom.getByRole('button', { name: /Start Auction for/ })
    await startBtn.waitFor({ state: 'visible', timeout: 10_000 })
    const startingBid = Number(await nom.locator('input[type="number"]').first().inputValue())
    await nom.getByRole('combobox').filter({ hasText: /^1 min$/ }).click()
    await nom.getByRole('option', { name: '30s' }).click()
    await startBtn.click()
    await expect(other.getByPlaceholder('Custom bid'), `the other player sees the auction for ${name} without a reload`).toBeVisible({ timeout: 20_000 })
    await other.locator(`button[title="Bid ${startingBid + 1} pts"]`).click()
    await other.getByRole('button', { name: /^BID$/ }).click()
    await expect(nom.locator(`button[title="Bid ${startingBid + 2} pts"]`), 'the nominator sees the bid without a reload').toBeVisible({ timeout: 15_000 })
    for (const [i, p] of pages.entries()) {
      await expect(p.getByRole('region', { name: 'Pick feed' }).getByText(name, { exact: true }).first(), `p${i + 1} pick feed lists ${name} without a reload`).toBeAttached({ timeout: 90_000 })
    }
    for (const [i, f] of frames.entries()) expect(f.pickEvents, `p${i + 1} got the pick as a Realtime event`).toBeGreaterThan(0)
    console.log(`[pick] ${name} sold to p${2 - nominator}; both pick feeds show it; Realtime pick events: ${frames.map((f) => f.pickEvents).join(', ')}`)
    printErrors(errors)
    expect(errors, 'console errors, page errors and HTTP >= 400 on any screen').toEqual([])

    await deleteDraftFromDashboard(host, code)
    createdCode = null
  } catch (e) {
    printErrors(errors)
    throw e
  } finally {
    if (createdCode) await deleteDraftFromDashboard(host, createdCode).catch((e) => console.log(`[cleanup] could not delete ${createdCode}: ${e}`))
  }
})

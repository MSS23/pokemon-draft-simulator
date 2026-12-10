import { test, expect, type Page, type BrowserContext } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

/**
 * Two real accounts drive a full snake draft on the deployed site:
 * sign in (host + guest) -> host creates room -> guest joins -> host starts ->
 * alternate picks until complete -> host deletes the draft.
 *
 * Auth: Clerk sign-in tokens (single-use) read from E2E_TOKENS_FILE
 * ({ e2e_host: { token }, e2e_guest: { token } }). After a successful sign-in
 * the storage state (live Clerk session cookies) is cached in the git-ignored
 * .auth/e2e/ so re-runs don't need tokens. State cached next to the tokens
 * file by older versions of this spec is not read: sign in again once.
 * Screenshots go to test-results/e2e-two-player/ (also ignored).
 *
 * Run against a preview/staging deployment. Production is refused unless
 * E2E_ALLOW_PROD=1, since each run creates real rows and uses rate limits:
 *   E2E_BASE_URL=https://<preview>.vercel.app E2E_TOKENS_FILE=/path/tokens.json \
 *     node node_modules/@playwright/test/cli.js test e2e/two-player-draft.spec.ts
 */

const TOKENS_FILE = process.env.E2E_TOKENS_FILE
const STATE_DIR = path.resolve('.auth/e2e')
const SHOT_DIR = path.resolve('test-results/e2e-two-player')
const PICKS_PER_TEAM = Number(process.env.E2E_PICKS ?? 6)
// Optional live checks: E2E_TIME_LIMIT=15 lets the first turn expire, E2E_CHAT=1 sends a lobby message.
const TIME_LIMIT = Number(process.env.E2E_TIME_LIMIT ?? 0)
// E2E_DRAFT_TYPE=auction: smoke check only (room loads for both, nomination panel shows, no crash).
const DRAFT_TYPE = process.env.E2E_DRAFT_TYPE ?? 'points'
const IS_PROD = /(^|\.)draftpokemon\.com$/i.test(new URL(process.env.E2E_BASE_URL ?? 'http://localhost').hostname)

test.skip(!TOKENS_FILE, 'E2E_TOKENS_FILE not set')
test.skip(IS_PROD && process.env.E2E_ALLOW_PROD !== '1', 'refusing to run against production without E2E_ALLOW_PROD=1')
test.setTimeout(10 * 60_000)

async function shot(page: Page, name: string) {
  fs.mkdirSync(SHOT_DIR, { recursive: true })
  // Failure shots capture the whole page: the Pokemon grid sits below the fold.
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), fullPage: name.startsWith('err-') }).catch(() => {})
}

/** Soft-deletes the draft with this room code from the host's dashboard. */
async function deleteDraftFromDashboard(host: Page, code: string) {
  await host.goto('/dashboard')
  // "All" lists the draft whatever its status (a failed run leaves it active or in setup).
  const allTab = host.getByRole('tab', { name: /^All/i })
  if (await allTab.waitFor({ state: 'visible', timeout: 15_000 }).then(() => true, () => false)) await allTab.click()
  // Scope to this room's card so another draft owned by the host is never hit.
  const card = host.locator('.card-interactive', { hasText: code }).first()
  const del = card.locator('button[title="Delete draft"]')
  await del.waitFor({ state: 'attached', timeout: 30_000 })
  await card.hover()
  await del.click()
  await host.getByRole('button', { name: 'Delete Draft' }).click()
  await expect(host.getByText(/Draft Deleted/i)).toBeVisible({ timeout: 20_000 })
}

async function signIn(ctx: BrowserContext, who: 'e2e_host' | 'e2e_guest'): Promise<Page> {
  const page = await ctx.newPage()
  fs.mkdirSync(STATE_DIR, { recursive: true })
  const stateFile = path.join(STATE_DIR, `${who}-state.json`)
  const isSignedIn = async () => {
    await page.goto('/dashboard')
    return page
      .waitForFunction(() => !!(window as unknown as { Clerk?: { user?: unknown } }).Clerk?.user, null, { timeout: 15_000 })
      .then(() => true, () => false)
  }
  if (fs.existsSync(stateFile)) {
    const cookies = JSON.parse(fs.readFileSync(stateFile, 'utf8')).cookies
    await ctx.addCookies(cookies)
    if (await isSignedIn()) return page
  }
  const tokens = JSON.parse(fs.readFileSync(TOKENS_FILE!, 'utf8'))
  const token = tokens[who]?.token
  expect(token, `${who} token present`).toBeTruthy()
  await page.goto(`/sign-in?__clerk_ticket=${encodeURIComponent(token)}`)
  await page
    .waitForFunction(() => !!(window as unknown as { Clerk?: { user?: unknown } }).Clerk?.user, null, { timeout: 30_000 })
    .catch(async () => {
      await shot(page, `${who}-signin-failed`)
      throw new Error(`${who}: ticket sign-in did not produce a Clerk user`)
    })
  fs.writeFileSync(stateFile, JSON.stringify(await ctx.storageState()))
  return page
}

async function dismissOverlays(page: Page) {
  for (const name of [/continue to draft/i, /got it/i]) {
    const b = page.getByRole('button', { name }).first()
    if (await b.isVisible().catch(() => false)) await b.click({ timeout: 2_000 }).catch(() => {})
  }
}

async function whoseTurn(host: Page, guest: Page): Promise<Page | null> {
  for (const p of [host, guest]) {
    const onClock = p.getByText(/You are on the clock|You — On the Clock/i).first()
    if (await onClock.isVisible().catch(() => false)) return p
  }
  return null
}

const pickLagMs: number[] = []

async function makePick(page: Page, label: string, host: Page, other: Page) {
  await dismissOverlays(page)
  await page.locator('[role="article"][aria-label]').first().waitFor({ state: 'visible', timeout: 20_000 })
  // PokemonCard labels unpickable cards "drafted", "unaffordable" or "would bust budget".
  const cards = page.locator(
    '[role="article"][aria-label]:not([aria-label*="drafted"]):not([aria-label*="unaffordable"]):not([aria-label*="would bust budget"])'
  )
  // Cheapest available card: the app budget-locks picks that would strand a later slot.
  const labels = await cards.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))
  const parsed = labels
    .map((l) => ({ l, name: l.split(',')[0], cost: Number((l.match(/(\d+) points/) ?? [])[1] ?? 999) }))
    .sort((x, y) => x.cost - y.cost)
  const skipTurn = async (why: string) => {
    // Skip lives in DraftControls, which only the host/admin sees.
    await host.getByRole('button', { name: /^skip$/i }).first().click()
    await host.getByRole('button', { name: 'Skip Turn' }).click()
    console.log(`[skip] ${label} ${why}: host skipped the turn`)
    return null
  }
  if (parsed.length === 0) return skipTurn('has no affordable card')
  const { l, name } = parsed[0]
  await page.locator(`[role="article"][aria-label="${l}"]`).first().click()
  const confirm = page.getByRole('button', { name: new RegExp(`^Draft ${name}$`) })
  if (!(await confirm.waitFor({ state: 'visible', timeout: 8_000 }).then(() => true, () => false))) {
    await page.keyboard.press('Escape')
    return skipTurn(`could not draft ${name}`)
  }
  await confirm.click()
  // Lag: confirm click until the other player's grid shows the card as drafted.
  const clicked = Date.now()
  const seen = await other.locator(`[role="article"][aria-label^="${name},"][aria-label*="drafted"]`).first()
    .waitFor({ state: 'attached', timeout: 20_000 }).then(() => true, () => false)
  if (seen) pickLagMs.push(Date.now() - clicked)
  await confirm.waitFor({ state: 'hidden', timeout: 20_000 })
  console.log(`[pick] ${label} drafted ${name} (${parsed[0].cost})`)
  return name
}

test('two accounts complete a snake draft end to end', async ({ browser }) => {
  const hostCtx = await browser.newContext()
  const guestCtx = await browser.newContext()
  // First-login onboarding tour ("Choose Your Guide") is a modal that would block clicks.
  for (const ctx of [hostCtx, guestCtx]) await ctx.addInitScript(() => { localStorage.setItem('tour:completed', '1'); localStorage.setItem('draft-tour-completed', '1') })
  const host = await signIn(hostCtx, 'e2e_host')
  const guest = await signIn(guestCtx, 'e2e_guest')
  console.log('[auth] both accounts signed in')
  // Browser errors from both players, printed when a step fails.
  const pageErrors: string[] = []
  for (const [who, p] of [['host', host], ['guest', guest]] as const) {
    p.on('pageerror', (e) => pageErrors.push(`${who} pageerror: ${String(e.stack ?? e.message).slice(0, 600)}`))
    p.on('console', (m) => { if (m.type() === 'error') pageErrors.push(`${who} console: ${m.text().split('\n').filter((l, i) => i === 0 || !l.includes('4bd1b696')).map((l) => l.replace(/https:\/\/[^/]+\/_next\/static\/chunks\//, '').replace(/\?dpl=[^:]+/, '')).join(' | ').slice(0, 900)}`) })
  }

  // Host creates the room through the same API the wizard uses. Set
  // E2E_ROOM_CODE to resume an existing room instead (create is rate-limited).
  let code = process.env.E2E_ROOM_CODE?.toUpperCase() ?? ''
  // Set while this run owns an undeleted draft; the finally block removes it.
  let createdCode: string | null = null
  if (!code) {
    const created = await host.evaluate(async ([picks, timeLimit, draftType, league]) => {
      const res = await fetch('/api/draft/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'E2E Draft',
          hostName: 'E2E Host',
          teamName: 'E2E Host Team',
          settings: {
            maxTeams: 2,
            draftType: draftType,
            timeLimit: timeLimit,
            pokemonPerTeam: picks,
            budgetPerTeam: 100,
            formatId: 'vgc-reg-mc',
            scoringSystem: 'budget',
            ...(league ? { createLeague: true, leagueWeeks: 4 } : {}),
          },
          isPublic: false,
        }),
      })
      return { status: res.status, body: await res.json().catch(() => ({})) }
    }, [PICKS_PER_TEAM, TIME_LIMIT, DRAFT_TYPE, !!process.env.E2E_LEAGUE] as const)
    expect(created.status, `create draft: ${JSON.stringify(created.body)}`).toBe(200)
    code = created.body.roomCode
    createdCode = code
    console.log(`[create] room ${code}`)
  }

  try {
    await host.goto(`/draft/${code.toLowerCase()}?userName=E2E%20Host&teamName=E2E%20Host%20Team&isHost=true`)
    await expect(host.getByRole('heading', { name: code })).toBeVisible({ timeout: 30_000 })
    await shot(host, '1-host-lobby')

    if (process.env.E2E_ROOM_CODE) {
      await guest.goto(`/draft/${code.toLowerCase()}`)
      await expect(guest.getByRole('heading', { name: code })).toBeVisible({ timeout: 30_000 })
      console.log('[resume] both in room', code)
    } else {
      // Guest joins through the UI.
      await guest.goto('/join-draft')
      await guest.getByLabel('Room code').fill(code)
      await guest.getByRole('button', { name: /find room/i }).click()
      const teamName = guest.locator('#teamName')
      await teamName.waitFor({ state: 'visible', timeout: 20_000 })
      await teamName.fill('E2E Guest Team')
      // #userName is read-only ("From Profile"); it fills itself once the account loads.
      await expect(guest.locator('#userName')).not.toHaveValue('', { timeout: 15_000 })
      await shot(guest, '2-guest-join-form')
      await guest.getByRole('button', { name: 'Join Draft' }).click()
      await guest.waitForURL(new RegExp(`/draft/${code.toLowerCase()}`), { timeout: 30_000 })
      await expect(guest.getByText(/host starts the draft/i)).toBeVisible({ timeout: 30_000 })
      console.log('[join] guest in lobby')
      await shot(guest, '3-guest-lobby')
    }

    // Host starts. Give both realtime subscriptions a moment to register first.
    await host.waitForTimeout(8_000)
    // Lobby chat: a message from the host reaches the guest live.
    if (process.env.E2E_CHAT) {
      const text = `gl hf ${Date.now()}`
      await host.getByLabel('Chat message', { exact: true }).fill(text)
      const sent = Date.now()
      await host.getByLabel('Send message', { exact: true }).click()
      await expect(guest.getByText(text), 'guest sees the host chat message').toBeVisible({ timeout: 15_000 })
      console.log(`[chat] guest saw host message after ${Date.now() - sent} ms`)
    }
    const start = host.getByRole('button', { name: /Start Draft/i })
    if (process.env.E2E_ROOM_CODE && !(await start.waitFor({ state: 'visible', timeout: 30_000 }).then(() => true, () => false))) {
      console.log('[start] skipped — draft already running')
    } else {
      await shot(host, '3b-host-before-start')
      await expect(start, 'start button appears once guest team is in').toBeVisible({ timeout: 30_000 }).catch(async (e) => {
        await shot(host, '3c-host-no-start-button')
        throw e
      })
      await start.click()
      console.log('[start] clicked')
    }
    await host.waitForTimeout(3_000)
    await dismissOverlays(host)
    await dismissOverlays(guest)
    await shot(host, '4-host-started')
    await shot(guest, '4-guest-started')

    if (DRAFT_TYPE === 'auction') {
      await host.waitForTimeout(6_000)
      await dismissOverlays(host)
      await dismissOverlays(guest)
      for (const p of [host, guest]) await expect(p.getByText('Something went wrong'), 'no crash in the auction room').toHaveCount(0)
      const nominate = await Promise.all([host, guest].map((p) => p.getByRole('heading', { name: 'Nominate' }).first().isVisible().catch(() => false)))
      await host.screenshot({ path: path.join(SHOT_DIR, 'a1-host-auction.png'), fullPage: true })
      await guest.screenshot({ path: path.join(SHOT_DIR, 'a1-guest-auction.png'), fullPage: true })
      console.log(`[auction] room loaded for both; nominate panel host=${nominate[0]} guest=${nominate[1]}`)
      expect(nominate.some(Boolean), 'a nomination panel is shown').toBe(true)
      if (!process.env.E2E_AUCTION_PLAY) return
      // Whole auction: each round one player nominates, the other bids if able, the timer sells it.
      const complete = () => host.getByText(/Draft Complete/i).first().isVisible().catch(() => false)
      for (let round = 1; round <= PICKS_PER_TEAM * 2 && !(await complete()); round++) {
        let nominator: Page | null = null
        for (let t = 0; t < 60 && !nominator && !(await complete()); t++) {
          await dismissOverlays(host); await dismissOverlays(guest)
          for (const p of [host, guest]) if (await p.getByText('Your Turn to Nominate!').isVisible().catch(() => false)) nominator = p
          if (!nominator) await host.waitForTimeout(1_000)
        }
        if (!nominator) break
        const nom = nominator as Page
        const bidder = nom === host ? guest : host
        const card = nom.locator('[role="article"][aria-label]:not([aria-label*="drafted"])').first()
        const name = ((await card.getAttribute('aria-label')) ?? '').split(',')[0]
        await card.click()
        await nom.getByRole('button', { name: /Start Auction for/i }).click()
        const began = Date.now()
        const quick = bidder.locator('button[title^="Bid $"]:not([disabled])').first()
        const canBid = await quick.waitFor({ state: 'visible', timeout: 8_000 }).then(() => true, () => false)
        if (canBid) { await quick.click(); await bidder.getByRole('button', { name: 'BID', exact: true }).click() }
        if (round === 1) { await bidder.waitForTimeout(2_000); await bidder.screenshot({ path: path.join(SHOT_DIR, 'a4-bidder-after-bid.png') }) }
        let sold = false
        while (!sold && Date.now() - began < 180_000) {
          for (const p of [host, guest]) if (await p.getByText('SOLD!').first().isVisible().catch(() => false)) sold = true
          if (!sold) await host.waitForTimeout(500)
        }
        if (!sold) { await host.screenshot({ path: path.join(SHOT_DIR, 'err-auction-host.png') }); await guest.screenshot({ path: path.join(SHOT_DIR, 'err-auction-guest.png') }) }
        expect(sold, `round ${round} resolves when its timer ends`).toBe(true)
        console.log(`[auction] round ${round}: ${nom === host ? 'host' : 'guest'} nominated ${name}, other bid=${canBid}, sold after ${((Date.now() - began) / 1000).toFixed(1)}s`)
        await host.waitForTimeout(6_000)
      }
      for (const p of [host, guest]) await expect(p.getByText('Something went wrong'), 'no crash in the auction').toHaveCount(0)
      await expect(host.getByText(/Draft Complete/i).first(), 'auction draft completes').toBeVisible({ timeout: 60_000 })
      console.log('[auction] draft complete')
      await host.screenshot({ path: path.join(SHOT_DIR, 'a5-host-auction-complete.png') })
      return
    }

    // Timer expiry: nobody picks on the first turn; the server must move the draft on.
    if (TIME_LIMIT > 0) {
      let first: Page | null = null
      for (let t = 0; t < 30 && !first; t++) { first = await whoseTurn(host, guest); if (!first) await host.waitForTimeout(500) }
      expect(first, 'someone is on the clock for the timeout check').not.toBeNull()
      const began = Date.now()
      let moved = false
      while (!moved && Date.now() - began < (TIME_LIMIT + 30) * 1000) {
        await host.waitForTimeout(500)
        const now = await whoseTurn(host, guest)
        moved = now !== null && now !== first
      }
      console.log(`[timer] limit ${TIME_LIMIT}s, turn moved=${moved} after ${((Date.now() - began) / 1000).toFixed(1)}s`)
      expect(moved, 'turn advances by itself after the timer expires').toBe(true)
    }

    // Alternate picks until the draft completes.
    const total = PICKS_PER_TEAM * 2
    const isComplete = () => host.getByText(/Draft Complete/i).first().isVisible().catch(() => false)
    for (let i = 1; i <= total; i++) {
      if (await isComplete()) break
      let turn: Page | null = null
      for (let tries = 0; tries < 30 && !turn && !(await isComplete()); tries++) {
        await dismissOverlays(host)
        await dismissOverlays(guest)
        turn = await whoseTurn(host, guest)
        if (!turn) await host.waitForTimeout(1_000)
      }
      if (!turn && (await isComplete())) break
      if (!turn) {
        await shot(host, `err-host-pick${i}`)
        await shot(guest, `err-guest-pick${i}`)
      }
      expect(turn, `pick ${i}: someone should be on the clock`).not.toBeNull()
      // Phone check mid-draft: layout, Chat button in the tab bar, a message reaches the host.
      if (process.env.E2E_MOBILE && i === 3) {
        await guest.setViewportSize({ width: 390, height: 844 })
        await guest.waitForTimeout(1_000)
        await shot(guest, 'm1-guest-drafting')
        await guest.getByRole('button', { name: /^Open chat/ }).click()
        const text = `phone msg ${Date.now()}`
        await guest.getByLabel('Chat message', { exact: true }).fill(text)
        await shot(guest, 'm2-guest-chat-sheet')
        await guest.getByLabel('Send message', { exact: true }).click()
        await expect(guest.getByText(text), 'phone message appears in the sheet').toBeVisible({ timeout: 15_000 })
        await expect(host.locator('[data-chat-toggle]'), 'host sees an unread badge').toHaveAttribute('aria-label', /unread/, { timeout: 15_000 })
        await guest.waitForTimeout(800)
        await guest.screenshot({ path: path.join(SHOT_DIR, 'm3-guest-chat-sent.png') })
        console.log('[mobile] chat sent from phone layout; host shows unread')
        await guest.getByLabel('Close chat').first().click()
        await guest.setViewportSize({ width: 1280, height: 720 })
        await guest.waitForTimeout(500)
        await host.waitForTimeout(2_500)
        await host.screenshot({ path: path.join(SHOT_DIR, 'd1-host-drafting.png') })
        await host.screenshot({ path: path.join(SHOT_DIR, 'd2-host-drafting-full.png'), fullPage: true })
      }
      await makePick(turn!, `#${i} ${turn === host ? 'host' : 'guest'}`, host, turn === host ? guest : host).catch(async (e) => {
        await shot(turn!, `err-pick${i}`)
        throw e
      })
    }

    if (pickLagMs.length) {
      const sorted = [...pickLagMs].sort((a, b) => a - b)
      console.log(`[lag] pick shown to the other player: median ${sorted[Math.floor(sorted.length / 2)]} ms, max ${sorted[sorted.length - 1]} ms, n=${sorted.length}`)
    }
    await expect(host.getByText(/Draft Complete/i).first()).toBeVisible({ timeout: 60_000 })
    console.log('[done] draft complete')
    await shot(host, '5-host-complete')

    // League smoke: the finished draft made a league; open each league page as the host.
    if (process.env.E2E_LEAGUE) {
      await host.waitForTimeout(6_000)
      await host.goto(`/draft/${code.toLowerCase()}/results`)
      await dismissOverlays(host)
      await host.getByRole('button', { name: /League/i }).first().click()
      await host.screenshot({ path: path.join(SHOT_DIR, 'l0-create-league-modal.png') })
      await host.getByRole('dialog').getByRole('button', { name: /Create League/i }).click()
      await host.waitForURL(/\/league\//, { timeout: 45_000 }).catch(() => {})
      if (!/\/league\//.test(host.url())) await host.screenshot({ path: path.join(SHOT_DIR, 'err-league-create.png') })
      const link = { getAttribute: async (_attr: string) => new URL(host.url()).pathname }
      const base = ((await link.getAttribute('href')) ?? '').split('?')[0].split('/').slice(0, 3).join('/')
      console.log(`[league] found ${base.slice(0, 16)}…`)
      for (const sub of ['', '/schedule', '/rankings', '/stats', '/trades', '/free-agents', '/admin', '/weekly-results']) {
        const res = await host.goto(base + sub, { waitUntil: 'networkidle', timeout: 45_000 }).catch(() => null)
        await host.waitForTimeout(1_500)
        const broken = await host.getByText(/Something went wrong|Application error|Page not found/i).count()
        await host.screenshot({ path: path.join(SHOT_DIR, `l-league${sub.replace('/', '-') || '-home'}.png`) })
        console.log(`[league] ${sub || '/'} status=${res?.status() ?? 'nav-fail'} errorUI=${broken}`)
      }
      console.log(`[errors] ${[...new Set(pageErrors)].filter((e) => !e.includes('404')).slice(0, 6).join(' || ').slice(0, 900)}`)
      return
    }

    // Host deletes the draft from the dashboard (regression for the deleted_by grant bug).
    await deleteDraftFromDashboard(host, code)
    createdCode = null
    console.log('[delete] ok')
    await shot(host, '6-host-deleted')
  } catch (e) {
    for (const p of [host, guest]) {
      const details = p.getByText('Show Details')
      if (await details.isVisible().catch(() => false)) {
        await details.click().catch(() => {})
        const box = await p.getByText('Something went wrong').locator('xpath=ancestor::div[3]').innerText().catch(() => '')
        console.log(`[boundary] ${box.slice(0, 9000)}`)
      }
    }
    console.log(`[errors] ${[...new Set(pageErrors)].slice(0, 10).join('\n[errors] ')}`)
    throw e
  } finally {
    // A failure anywhere above must not leave this run's draft behind.
    if (createdCode) {
      const leftover = createdCode
      await deleteDraftFromDashboard(host, leftover).then(
        () => console.log(`[cleanup] deleted room ${leftover}`),
        (e) => console.log(`[cleanup] could not delete room ${leftover}: ${e}`)
      )
    }
  }
})

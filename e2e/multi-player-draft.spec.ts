import { test, expect, type Page } from '@playwright/test'
import { shot, deleteDraftFromDashboard, dismissOverlays, whoseTurn, makePick, pickLagMs } from './helpers'

/**
 * N real accounts (E2E_PLAYERS, default 4, max 8) play a full snake draft:
 * player 1 creates the room, the rest join through /join-draft, the host
 * starts, every turn is picked by whoever is on the clock, then the host
 * deletes the draft.
 *
 * Accounts are the Clerk DEVELOPMENT users e2e_p1..e2e_p8. The spec mints a
 * single-use sign-in token for each from E2E_CLERK_SECRET_KEY, which must be
 * an sk_test_ key: a live key is refused, so this never runs on production.
 * Local run against the local Supabase stack: see docs/LOCAL_E2E.md.
 */

const SECRET = process.env.E2E_CLERK_SECRET_KEY ?? ''
const PLAYERS = Math.min(8, Math.max(2, Number(process.env.E2E_PLAYERS ?? 4)))
const PICKS_PER_TEAM = Number(process.env.E2E_PICKS ?? 6)
// Seconds per pick; 0 = no timer. With a timer, pick 5 is left to run out so the server auto-picks.
const TIME_LIMIT = Number(process.env.E2E_TIME_LIMIT ?? 0)
const FORMAT = process.env.E2E_FORMAT ?? 'vgc-reg-md'

test.skip(!SECRET, 'E2E_CLERK_SECRET_KEY not set')
test.skip(!!SECRET && !SECRET.startsWith('sk_test_'), 'E2E_CLERK_SECRET_KEY must be a Clerk development key (sk_test_)')
test.setTimeout(15 * 60_000)

async function clerk(pathname: string, init?: RequestInit) {
  const res = await fetch(`https://api.clerk.com/v1${pathname}`, {
    ...init,
    headers: { Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' },
  })
  const body = await res.json()
  expect(res.ok, `Clerk ${pathname}: ${JSON.stringify(body).slice(0, 300)}`).toBe(true)
  return body
}

async function signInToken(username: string): Promise<string> {
  const users = await clerk(`/users?username=${encodeURIComponent(username)}`)
  expect(users.length, `Clerk dev user ${username} exists`).toBe(1)
  const t = await clerk('/sign_in_tokens', { method: 'POST', body: JSON.stringify({ user_id: users[0].id, expires_in_seconds: 600 }) })
  return t.token
}

test(`${PLAYERS} accounts complete a snake draft end to end`, async ({ browser }) => {
  const pages: Page[] = []
  const errors: string[] = []
  // A page that is deliberately offline logs failed requests; those are not app errors.
  const muted = new Set<number>()
  // One at a time: parallel ticket sign-ins on the Clerk dev instance time out now and then.
  for (let i = 0; i < PLAYERS; i++) {
    const ctx = await browser.newContext(i === 1 && process.env.E2E_MOBILE_GUEST === '1'
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
      : {})
    await ctx.addInitScript(() => { localStorage.setItem('tour:completed', '1'); localStorage.setItem('draft-tour-completed', '1') })
    const page = await ctx.newPage()
    page.on('pageerror', (e) => { if (!muted.has(i)) errors.push(`p${i + 1} pageerror: ${String(e.message).slice(0, 300)}`) })
    page.on('console', m => {
      if (m.type() === 'warning') {
        console.log('Browser warning:', m.text().split('?')[0])
        if (/^(Clerk: Clerk has been loaded with development keys|The resource .* was preloaded)/.test(m.text())) return
      } else if (m.type() !== 'error' || muted.has(i)) return
      errors.push(`p${i + 1} console: ${m.text().slice(0, 300)}`)
    })
    page.on('response', (r) => { if (r.status() >= 400 && !muted.has(i)) errors.push(`p${i + 1} http ${r.status()}: ${r.url().split('?')[0].slice(0, 160)}`) })
    const hasUser = (timeout: number) => page.waitForFunction(() => !!(window as unknown as { Clerk?: { user?: unknown } }).Clerk?.user, null, { timeout }).then(() => true, () => false)
    let ok = false
    for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
      await page.goto(`/sign-in?__clerk_ticket=${encodeURIComponent(await signInToken(`e2e_p${i + 1}`))}`)
      ok = await hasUser(30_000)
    }
    expect(ok, `e2e_p${i + 1} signed in`).toBe(true)
    // A server-protected page proves the session cookie reached the server, not just clerk-js.
    await page.goto('/dashboard')
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 })
    pages[i] = page
  }
  const [host, ...guests] = pages
  console.log(`[auth] ${PLAYERS} accounts signed in`)

  const created = await host.evaluate(async ([maxTeams, picks, timeLimit, formatId]) => {
    const res = await fetch('/api/draft/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `E2E ${maxTeams}-player`,
        hostName: 'E2E P1',
        teamName: 'Team P1',
        settings: { maxTeams, draftType: 'points', timeLimit, pokemonPerTeam: picks, budgetPerTeam: 100, formatId, scoringSystem: 'budget' },
        isPublic: false,
      }),
    })
    return { status: res.status, body: await res.json().catch(() => ({})) }
  }, [PLAYERS, PICKS_PER_TEAM, TIME_LIMIT, FORMAT] as const)
  expect(created.status, `create draft: ${JSON.stringify(created.body)}`).toBe(200)
  const code: string = created.body.roomCode
  let createdCode: string | null = code
  console.log(`[create] room ${code}`)

  try {
    await host.goto(`/draft/${code.toLowerCase()}?userName=E2E%20P1&teamName=Team%20P1&isHost=true`)
    await expect(host.getByRole('heading', { name: code })).toBeVisible({ timeout: 30_000 })

    // Guests join one after another, as people do from a shared link.
    for (const [i, g] of guests.entries()) {
      await g.goto('/join-draft')
      await g.getByLabel('Room code').fill(code)
      await g.getByRole('button', { name: /find room/i }).click()
      const teamName = g.locator('#teamName')
      await teamName.waitFor({ state: 'visible', timeout: 20_000 })
      await teamName.fill(`Team P${i + 2}`)
      await expect(g.locator('#userName')).not.toHaveValue('', { timeout: 15_000 })
      await g.getByRole('button', { name: 'Join Draft' }).click()
      await g.waitForURL(new RegExp(`/draft/${code.toLowerCase()}`), { timeout: 30_000 })
      await expect(g.getByText(/host starts the draft/i)).toBeVisible({ timeout: 30_000 })
      console.log(`[join] p${i + 2} in lobby`)
    }
    // The host lobby lists every team live, without a reload.
    for (let i = 2; i <= PLAYERS; i++) await expect(host.getByText(`Team P${i}`).first(), `host sees Team P${i}`).toBeVisible({ timeout: 20_000 })
    await shot(host, `n${PLAYERS}-1-host-lobby`)

    await host.getByRole('button', { name: /Start Draft/i }).click()
    console.log('[start] clicked')
    await host.waitForTimeout(3_000)

    const total = PICKS_PER_TEAM * PLAYERS
    const isComplete = () => host.getByText(/Draft Complete/i).first().isVisible().catch(() => false)
    for (let i = 1; i <= total * 2 && !(await isComplete()); i++) {
      let turn: Page | null = null
      for (let t = 0; t < 30 && !turn && !(await isComplete()); t++) {
        for (const p of pages) await dismissOverlays(p)
        turn = await whoseTurn(...pages)
        if (!turn) await host.waitForTimeout(1_000)
      }
      if (!turn && (await isComplete())) break
      if (!turn) for (const [j, p] of pages.entries()) await shot(p, `err-n${PLAYERS}-p${j + 1}-pick${i}`)
      expect(turn, `pick ${i}: exactly one player should be on the clock`).not.toBeNull()
      // Never two players on the clock at once.
      const onClock = await Promise.all(pages.map((p) => p.getByText(/P\d+ · You$|You are on the clock|You — On the Clock/i).first().isVisible().catch(() => false)))
      expect(onClock.filter(Boolean).length, `pick ${i}: players on the clock`).toBe(1)
      const who = pages.indexOf(turn!)

      // Timer expiry: nobody picks; the server must auto-pick and move the turn on every screen.
      if (TIME_LIMIT > 0 && i === 5) {
        const feed = host.getByRole('region', { name: 'Pick feed' })
        const before = await feed.locator('li, [role="listitem"]').count().catch(() => 0)
        await expect.poll(async () => {
          if (await isComplete()) return 'moved'
          const now = await whoseTurn(...pages)
          return now && now !== turn ? 'moved' : 'waiting'
        }, { timeout: (TIME_LIMIT + 60) * 1000, intervals: [1000], message: 'timer ran out and the turn moved without a click' }).toBe('moved')
        console.log(`[timer] p${who + 1} let the ${TIME_LIMIT}s clock run out; turn moved (feed rows ${before} -> ${await feed.locator('li, [role="listitem"]').count().catch(() => 0)})`)
        continue
      }

      // Network drop: one bystander goes offline for a pick, comes back and must catch up.
      if (i === 7 && PLAYERS >= 4) {
        const other = pages[(who + 1) % PLAYERS]
        const v = pages.findIndex((p) => p !== turn && p !== host && p !== other)
        if (v >= 0) {
          muted.add(v)
          await pages[v].context().setOffline(true)
          await makePick(turn!, `#${i} p${who + 1}`, host, other)
          await pages[v].waitForTimeout(6_000)
          await pages[v].context().setOffline(false)
          await expect.poll(async () => {
            const feeds = await Promise.all(pages.map((p) => p.getByRole('region', { name: 'Pick feed' }).innerText().catch(() => '')))
            return feeds.every((f) => f.replace(/\s+/g, ' ') === feeds[0].replace(/\s+/g, ' ')) && feeds[0].length > 0
          }, { timeout: 40_000, message: 'the player who was offline shows the same pick feed as everyone' }).toBe(true)
          await pages[v].waitForTimeout(2_000)
          muted.delete(v)
          console.log(`[offline] p${v + 1} was offline during pick ${i} and caught up`)
          continue
        }
      }
      // Lag is measured on the next player in seat order.
      await makePick(turn!, `#${i} p${who + 1}`, host, pages[(who + 1) % PLAYERS])

      // Undo: the host takes back pick 2; the same player is on the clock again, for everyone.
      if (i === 2) {
        await dismissOverlays(host)
        await host.getByRole('button', { name: /^Undo$|Undo last pick/i }).first().click()
        await host.getByRole('button', { name: 'Undo Pick' }).click()
        // Every screen must agree: only the player whose pick was undone is on the clock.
        await expect.poll(async () => {
          const on = await Promise.all(pages.map((p) => p.getByText(/P\d+ · You$|You are on the clock|You — On the Clock/i).first().isVisible().catch(() => false)))
          return on.map((v, j) => (v ? j : -1)).filter((j) => j >= 0).join(',')
        }, { timeout: 20_000, message: 'after undo only the same player is on the clock' }).toBe(String(who))
        console.log(`[undo] pick ${i} undone, p${who + 1} back on the clock`)
      }
      // Reconnect: a player reloads mid-draft and the draft carries on in step.
      if (i === 4) {
        const back = pages[(who + 2) % PLAYERS]
        // A reload aborts in-flight requests; those are not app errors.
        muted.add(pages.indexOf(back))
        await back.reload()
        setTimeout(() => muted.delete(pages.indexOf(back)), 3_000)
        await back.waitForTimeout(8_000)
        await shot(back, `n${PLAYERS}-reconnect`)
        console.log(`[reconnect] p${pages.indexOf(back) + 1} reloaded`)
      }
    }

    if (pickLagMs.length) {
      const s = [...pickLagMs].sort((a, b) => a - b)
      console.log(`[lag] pick shown to another player: median ${s[Math.floor(s.length / 2)]} ms, max ${s[s.length - 1]} ms, n=${s.length}`)
    }
    for (const p of pages) await expect(p.getByText(/Draft Complete/i).first(), 'every player sees the draft complete').toBeVisible({ timeout: 60_000 })
    console.log('[done] draft complete for all players')
    console.log(`[errors] ${errors.length ? [...new Set(errors)].slice(0, 12).join('\n[errors] ') : 'none'}`)
    await shot(host, `n${PLAYERS}-2-host-complete`)

    await deleteDraftFromDashboard(host, code)
    createdCode = null
    console.log('[delete] ok')
    expect(errors).toEqual([])
  } catch (e) {
    console.log(`[errors] ${[...new Set(errors)].slice(0, 12).join('\n[errors] ')}`)
    throw e
  } finally {
    if (createdCode) await deleteDraftFromDashboard(host, createdCode).catch((e) => console.log(`[cleanup] could not delete ${createdCode}: ${e}`))
  }
})

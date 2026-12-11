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
  // One at a time: parallel ticket sign-ins on the Clerk dev instance time out now and then.
  for (let i = 0; i < PLAYERS; i++) {
    const ctx = await browser.newContext()
    await ctx.addInitScript(() => { localStorage.setItem('tour:completed', '1'); localStorage.setItem('draft-tour-completed', '1') })
    const page = await ctx.newPage()
    page.on('pageerror', (e) => errors.push(`p${i + 1} pageerror: ${String(e.message).slice(0, 300)}`))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`p${i + 1} console: ${m.text().slice(0, 300)}`) })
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

  const created = await host.evaluate(async ([maxTeams, picks]) => {
    const res = await fetch('/api/draft/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `E2E ${maxTeams}-player`,
        hostName: 'E2E P1',
        teamName: 'Team P1',
        settings: { maxTeams, draftType: 'points', timeLimit: 0, pokemonPerTeam: picks, budgetPerTeam: 100, formatId: 'vgc-reg-mc', scoringSystem: 'budget' },
        isPublic: false,
      }),
    })
    return { status: res.status, body: await res.json().catch(() => ({})) }
  }, [PLAYERS, PICKS_PER_TEAM] as const)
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
      const onClock = await Promise.all(pages.map((p) => p.getByText(/You are on the clock|You — On the Clock/i).first().isVisible().catch(() => false)))
      expect(onClock.filter(Boolean).length, `pick ${i}: players on the clock`).toBe(1)
      const who = pages.indexOf(turn!)
      // Lag is measured on the next player in seat order.
      await makePick(turn!, `#${i} p${who + 1}`, host, pages[(who + 1) % PLAYERS])
    }

    if (pickLagMs.length) {
      const s = [...pickLagMs].sort((a, b) => a - b)
      console.log(`[lag] pick shown to another player: median ${s[Math.floor(s.length / 2)]} ms, max ${s[s.length - 1]} ms, n=${s.length}`)
    }
    for (const p of pages) await expect(p.getByText(/Draft Complete/i).first(), 'every player sees the draft complete').toBeVisible({ timeout: 60_000 })
    console.log('[done] draft complete for all players')
    await shot(host, `n${PLAYERS}-2-host-complete`)

    await deleteDraftFromDashboard(host, code)
    createdCode = null
    console.log('[delete] ok')
  } catch (e) {
    console.log(`[errors] ${[...new Set(errors)].slice(0, 12).join('\n[errors] ')}`)
    throw e
  } finally {
    if (createdCode) await deleteDraftFromDashboard(host, createdCode).catch((e) => console.log(`[cleanup] could not delete ${createdCode}: ${e}`))
  }
})

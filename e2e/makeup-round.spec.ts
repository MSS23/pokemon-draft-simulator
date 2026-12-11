import { test, expect, type Page } from '@playwright/test'
import { deleteDraftFromDashboard, dismissOverlays, makePick, pageReloaded, printErrors, shot, signInPlayers } from './helpers'

/**
 * Make-up round in a browser. A snake draft with timeoutAction
 * 'wishlist_then_skip' (see "League clock rules" in CLAUDE.md): on turn 2 the
 * player on the clock has an empty wishlist and lets the timer run out, so the
 * server skips the turn and records an owed pick. The draft carries on, and
 * after the regular rounds the make-up turn comes back to that player, who
 * picks; the draft then completes with every roster full.
 *
 * The skipped player reloads right after the skip, before the make-up turn.
 *
 * At every turn all screens must name the same slot and the same team on the
 * clock, and at the end all screens must list the same rosters.
 * Accounts and local setup: docs/LOCAL_E2E.md. Last line: [errors] none
 */

const SECRET = process.env.E2E_CLERK_SECRET_KEY ?? ''
const PLAYERS = Math.min(3, Math.max(2, Number(process.env.E2E_PLAYERS ?? 2)))
const PICKS = 6 // the API minimum for a points draft
const TIME_LIMIT = 30 // seconds per pick
const SKIP_TURN = 2

test.skip(!SECRET, 'E2E_CLERK_SECRET_KEY not set')
test.skip(!!SECRET && !SECRET.startsWith('sk_test_'), 'E2E_CLERK_SECRET_KEY must be a Clerk development key (sk_test_)')
test.setTimeout(8 * 60_000)

/** What one screen says about the turn: the phone hero is in the DOM at every width. */
const readClock = (p: Page) => p.evaluate(() => {
  const rows = document.querySelectorAll('[data-testid="on-the-clock-compact"] div.min-w-0.flex-1 > div')
  const slot = rows[0]?.textContent?.trim() ?? ''
  return { slot: slot.replace(/ · You$/, ''), team: rows[1]?.textContent?.trim() ?? '', mine: slot.endsWith(' · You') }
}).catch(() => ({ slot: '', team: '', mine: false }))

test(`${PLAYERS} players: a timed-out turn is skipped and made up after the regular rounds`, async ({ browser }) => {
  const { pages, errors } = await signInPlayers(browser, PLAYERS, SECRET)
  const [host, ...guests] = pages
  const teamOf = (p: Page) => `Team P${pages.indexOf(p) + 1}`

  const created = await host.evaluate(async ([maxTeams, picks, timeLimit]) => {
    const res = await fetch('/api/draft/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `E2E make-up ${maxTeams}-player`,
        hostName: 'E2E P1',
        teamName: 'Team P1',
        settings: {
          maxTeams, draftType: 'points', timeLimit, timeoutAction: 'wishlist_then_skip',
          pokemonPerTeam: picks, budgetPerTeam: 100, formatId: 'vgc-reg-md', scoringSystem: 'budget',
        },
        isPublic: false,
      }),
    })
    return { status: res.status, body: await res.json().catch(() => ({})) }
  }, [PLAYERS, PICKS, TIME_LIMIT] as const)
  expect(created.status, `create draft: ${JSON.stringify(created.body)}`).toBe(200)
  const code: string = created.body.roomCode
  let createdCode: string | null = code
  console.log(`[create] room ${code}, ${TIME_LIMIT}s clock, wishlist_then_skip`)

  /** Waits until every screen shows the same slot and team, and that slot is `expected`. */
  const agreedTurn = async (expected: RegExp, what: string) => {
    let seen: Awaited<ReturnType<typeof readClock>>[] = []
    await expect.poll(async () => {
      for (const p of pages) await dismissOverlays(p)
      seen = await Promise.all(pages.map(readClock))
      const same = seen.every((s) => s.slot === seen[0].slot && s.team === seen[0].team)
      return same && expected.test(seen[0].slot) ? 'agreed' : seen.map((s, i) => `p${i + 1}: ${s.slot} / ${s.team}`).join(' ; ')
    }, { timeout: 60_000, intervals: [500], message: `${what}: every screen shows the same slot and team on the clock` }).toBe('agreed')
    // Exactly one screen says the turn is its own, and it is the screen of the named team.
    const mine = seen.map((s, i) => (s.mine ? i : -1)).filter((i) => i >= 0)
    expect(mine.length, `${what}: screens that say "You"`).toBe(1)
    expect(teamOf(pages[mine[0]]), `${what}: the screen on the clock belongs to the named team`).toBe(seen[0].team)
    return { page: pages[mine[0]], team: seen[0].team, slot: seen[0].slot }
  }
  /** Picks in each screen's feed (skip markers left out). */
  const feedCounts = () => Promise.all(pages.map((p) => p.locator('[data-testid^="feed-"]').filter({ hasNotText: 'Skipped' }).count()))

  try {
    await host.goto(`/draft/${code.toLowerCase()}?userName=E2E%20P1&teamName=Team%20P1&isHost=true`)
    await expect(host.getByRole('heading', { name: code })).toBeVisible({ timeout: 30_000 })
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
    }
    for (let i = 2; i <= PLAYERS; i++) await expect(host.getByText(`Team P${i}`).first(), `host sees Team P${i}`).toBeVisible({ timeout: 20_000 })
    await host.getByRole('button', { name: /Start Draft/i }).click()
    console.log('[start] clicked')

    const regularTurns = PLAYERS * PICKS
    const rosters = new Map<string, string[]>()
    let skipped = ''
    for (let turn = 1; turn <= regularTurns; turn++) {
      const slot = `R${Math.ceil(turn / PLAYERS)} · P${((turn - 1) % PLAYERS) + 1}`
      const now = await agreedTurn(new RegExp(`^${slot}$`), `turn ${turn}`)
      if (turn === SKIP_TURN) {
        // Nobody picks and the wishlist is empty: the server must skip, not auto-pick.
        skipped = now.team
        const before = await feedCounts()
        const next = `R${Math.ceil((turn + 1) / PLAYERS)} · P${(turn % PLAYERS) + 1}`
        await agreedTurn(new RegExp(`^${next}$`), `turn ${turn} timed out`)
        expect(await feedCounts(), 'a skipped turn adds no pick on any screen').toEqual(before)
        for (const p of pages) await expect(p.getByTestId(`feed-${turn}`), 'every feed marks the skip and the owed pick').toContainText(`Skipped (make-up later)${skipped}`, { timeout: 20_000 })
        console.log(`[skip] turn ${turn}: ${skipped} let the ${TIME_LIMIT}s clock run out; no pick made, turn moved to ${next}`)
        // The skipped player reloads: the page must come back with the skip, the owed pick and the same turn.
        await now.page.reload()
        pageReloaded(now.page)
        await agreedTurn(new RegExp(`^${next}$`), `turn ${turn + 1} after ${skipped} reloaded`)
        await expect(now.page.getByTestId(`feed-${turn}`), 'the reloaded feed still marks the skip').toContainText(`Skipped (make-up later)${skipped}`, { timeout: 20_000 })
        expect(await feedCounts(), 'the reloaded screen lists the same picks as the others').toEqual(before)
        console.log(`[reload] ${skipped} reloaded after the skip; all ${PLAYERS} screens still agree on ${next}`)
        continue
      }
      const name = await makePick(now.page, `#${turn} ${now.team}`, host, pages[(pages.indexOf(now.page) + 1) % PLAYERS])
      expect(name, `turn ${turn}: ${now.team} drafted a Pokemon`).not.toBeNull()
      rosters.set(now.team, [...(rosters.get(now.team) ?? []), name!])
    }

    // The owed pick: one more turn, labelled make-up, for the team that was skipped.
    const makeup = await agreedTurn(/^Make-up/, 'make-up turn')
    expect(makeup.team, 'the make-up turn belongs to the skipped team').toBe(skipped)
    for (const p of pages) await expect(p.getByTestId('makeup-badge').first(), 'make-up badge on every screen').toBeAttached()
    expect(rosters.get(skipped)?.length, 'skipped team is one short before its make-up pick').toBe(PICKS - 1)
    await shot(host, `makeup-${PLAYERS}-1-makeup-turn`)
    const name = await makePick(makeup.page, `make-up ${makeup.team}`, host, pages[(pages.indexOf(makeup.page) + 1) % PLAYERS])
    expect(name, 'make-up pick drafted a Pokemon').not.toBeNull()
    rosters.get(skipped)!.push(name!)
    console.log(`[makeup] ${makeup.slot}: ${skipped} made its owed pick`)

    for (const p of pages) await expect(p.getByText(/Draft Complete/i).first(), 'every player sees the draft complete').toBeVisible({ timeout: 60_000 })
    // Final rosters as each screen's Draft Recap lists them ("#13 / Azumarill / Team P2"), in pick order.
    const screenRosters = async (p: Page) => {
      const out: Record<string, string[]> = {}
      for (const [, name, team] of (await p.locator('main').innerText()).matchAll(/#\d+\n([^\n]+)\n(Team P\d)\n/g)) (out[team] ??= []).push(name)
      return out
    }
    const expected = Object.fromEntries(rosters)
    for (const [i, p] of pages.entries()) {
      await expect.poll(() => screenRosters(p), { timeout: 30_000, message: `p${i + 1} lists the final rosters that were drafted` }).toEqual(expected)
    }
    for (const [team, names] of rosters) expect(names.length, `${team} has a full roster`).toBe(PICKS)
    console.log(`[rosters] ${[...rosters].map(([team, names]) => `${team} ${names.length}/${PICKS}`).join(', ')}; same on all ${PLAYERS} screens`)
    await shot(host, `makeup-${PLAYERS}-2-complete`)
    console.log('[done] draft complete for all players')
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

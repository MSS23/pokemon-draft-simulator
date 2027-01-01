import { test, expect, type Page, type WebSocketRoute } from '@playwright/test'
import { shot, deleteDraftFromDashboard, dismissOverlays, cheapestFirst, pageReloaded, signInPlayers, printErrors } from './helpers'

/**
 * 2 or 3 real accounts (E2E_PLAYERS, default 2) play a full auction draft: player 1 creates the
 * room, the rest join through /join-draft, the host starts, the team on the clock nominates,
 * another team bids, the 30 s clock runs out and the server resolves the auction. After every
 * auction each screen must show the winner's Pokemon and reduced budget. Ends on "Draft Complete".
 * Auction 1: a player who did not nominate reloads while the lot is live and must show the same
 * lot, bid and time left as the others. A later auction (3 with 2 players, 2 with 3): another
 * player, who is not bidding, is offline across the bid and must show it after coming back,
 * then the same budgets and pick feed as everyone.
 * Accounts and safety rules: see multi-player-draft.spec.ts and docs/LOCAL_E2E.md.
 */

const SECRET = process.env.E2E_CLERK_SECRET_KEY ?? ''
const PLAYERS = Math.min(3, Math.max(2, Number(process.env.E2E_PLAYERS ?? 2)))
const PICKS_PER_TEAM = Number(process.env.E2E_PICKS ?? 2)
const BUDGET = 100

test.skip(!SECRET, 'E2E_CLERK_SECRET_KEY not set')
test.skip(!!SECRET && !SECRET.startsWith('sk_test_'), 'E2E_CLERK_SECRET_KEY must be a Clerk development key (sk_test_)')
test.setTimeout(15 * 60_000)

/** Budget left for a team as this page's Teams view shows it (auction rooms have no teams strip), or null when not shown. */
async function shownBudget(page: Page, team: string): Promise<number | null> {
  const toggle = page.getByRole('group', { name: 'Board view' }).getByRole('button', { name: 'Teams' })
  if ((await toggle.getAttribute('aria-pressed').catch(() => null)) === 'false') await toggle.click()
  const text = await page.locator('#tour-team-rosters').innerText().catch(() => '')
  const m = text.match(new RegExp(`${team}[\\s\\S]*?(\\d+)\\s*pts`))
  return m ? Number(m[1]) : null
}

/** The live lot as one screen shows it: name, current bid and seconds left. null when no auction is shown. */
const readLot = (p: Page) => p.evaluate(() => {
  const live = Array.from(document.querySelectorAll('span')).find((el) => el.textContent === 'Live Auction')
  let root: Element | null = live ?? null
  while (root && !root.querySelector('h2')) root = root.parentElement
  if (!root) return null
  const [m, sec] = (root.querySelector('span.font-mono')?.textContent ?? '').split(':').map(Number)
  return { name: root.querySelector('h2')?.textContent?.trim() ?? '', bid: root.querySelector('[aria-live="polite"]')?.textContent?.trim() ?? '', secs: m * 60 + sec }
}).catch(() => null)

/**
 * Playwright's setOffline blocks new requests but leaves an open WebSocket alone, so Realtime
 * would keep delivering. This routes the page's Realtime sockets through the spec: `cut()` goes
 * offline and closes them, and refuses new ones until `restore()`.
 */
async function cuttableNetwork(page: Page) {
  let down = false
  const open = new Set<{ page: WebSocketRoute; server: WebSocketRoute }>()
  // Topics the server accepted a join for since the last restore().
  const rejoined = new Set<string>()
  await page.routeWebSocket(/\/realtime\//, (ws) => {
    if (down) return void ws.close()
    const pair = { page: ws, server: ws.connectToServer() }
    open.add(pair)
    const joinRefs = new Map<string, string>()
    // Phoenix frames are objects (vsn 1) or [join_ref, ref, topic, event, payload] arrays (vsn 2).
    const frame = (raw: string | Buffer) => {
      try {
        const m = JSON.parse(String(raw))
        return Array.isArray(m) ? { ref: String(m[1]), topic: String(m[2]), event: String(m[3]), payload: m[4] } : { ref: String(m.ref), topic: String(m.topic), event: String(m.event), payload: m.payload }
      } catch { return null }
    }
    ws.onMessage((raw) => {
      const m = frame(raw)
      if (m?.event === 'phx_join') joinRefs.set(m.ref, m.topic)
      pair.server.send(raw)
    })
    pair.server.onMessage((raw) => {
      const m = frame(raw)
      if (m?.event === 'phx_reply' && m.payload?.status === 'ok' && joinRefs.has(m.ref)) rejoined.add(joinRefs.get(m.ref)!.replace(/^realtime:/, '').replace(/[0-9a-f-]{36}/, '<draft>'))
      ws.send(raw)
    })
    ws.onClose((code, reason) => { open.delete(pair); void pair.server.close({ code, reason }) })
  })
  return {
    cut: async () => {
      down = true
      await page.context().setOffline(true)
      for (const pair of open) { void pair.page.close(); void pair.server.close() }
      open.clear()
    },
    restore: async () => { down = false; rejoined.clear(); await page.context().setOffline(false) },
    rejoined: () => [...rejoined].sort(),
  }
}

/**
 * Errors a page logs only because its network was cut. Only the offline player's own errors
 * from the offline window are tested against this list; nothing else is excluded:
 *  1. the browser's "Failed to load resource: net::ERR_INTERNET_DISCONNECTED";
 *  2. the app's log of a fetch that failed for that reason ("TypeError: Failed to fetch");
 *  3. useWishlistSync's log of its Realtime channel going down with the socket.
 */
const OFFLINE_NOISE = [
  /net::ERR_INTERNET_DISCONNECTED/,
  /"level":"error","scope":"[^"]+","message":"TypeError: Failed to fetch"/,
  /"scope":"UseWishlistSync","message":"Wishlist subscription error for draft /,
]

test(`${PLAYERS} accounts complete an auction draft end to end`, async ({ browser }) => {
  const { pages, errors } = await signInPlayers(browser, PLAYERS, SECRET)
  const [host, ...guests] = pages
  const network = await Promise.all(pages.map(cuttableNetwork))

  const created = await host.evaluate(async ([maxTeams, picks, budget]) => {
    const res = await fetch('/api/draft/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `E2E auction ${maxTeams}-player`,
        hostName: 'E2E P1',
        teamName: 'Team P1',
        settings: { maxTeams, draftType: 'auction', timeLimit: 0, pokemonPerTeam: picks, budgetPerTeam: budget, formatId: 'vgc-reg-md', scoringSystem: 'budget' },
        isPublic: false,
      }),
    })
    return { status: res.status, body: await res.json().catch(() => ({})) }
  }, [PLAYERS, PICKS_PER_TEAM, BUDGET] as const)
  expect(created.status, `create draft: ${JSON.stringify(created.body)}`).toBe(200)
  const code: string = created.body.roomCode
  let createdCode: string | null = code
  console.log(`[create] auction room ${code}`)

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
      console.log(`[join] p${i + 2} in lobby`)
    }
    for (let i = 2; i <= PLAYERS; i++) await expect(host.getByText(`Team P${i}`).first(), `host sees Team P${i}`).toBeVisible({ timeout: 20_000 })
    await host.getByRole('button', { name: /Start Draft/i }).click()
    console.log('[start] clicked')

    const isComplete = () => host.getByText(/Draft Complete/i).first().isVisible().catch(() => false)
    const canNominate = (p: Page) => p.getByText('Your Turn to Nominate!').isVisible().catch(() => false)
    const won = pages.map(() => 0)
    const spent = pages.map(() => 0)
    const offlineExcluded = new Map<string, number>()
    let reloadedIdx = -1
    let offlineDone = false

    for (let n = 1; n <= PICKS_PER_TEAM * PLAYERS * 2 && !(await isComplete()); n++) {
      // Exactly one team is asked to nominate.
      let nominator = -1
      await expect.poll(async () => {
        for (const p of pages) await dismissOverlays(p)
        if (await isComplete()) return 1
        const on = await Promise.all(pages.map(canNominate))
        nominator = on.indexOf(true)
        return on.filter(Boolean).length
      }, { timeout: 60_000, intervals: [1000], message: `auction ${n}: exactly one player is asked to nominate` }).toBe(1)
      if (await isComplete()) break
      const nom = pages[nominator]

      // Nominate the cheapest undrafted Pokemon, with the shortest (30 s) clock.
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
      console.log(`[nominate] #${n} p${nominator + 1} put ${name} up at $${startingBid}`)

      // Every screen shows the live auction.
      for (const [j, p] of pages.entries()) await expect(p.getByPlaceholder('Custom bid'), `p${j + 1} sees the auction for ${name}`).toBeVisible({ timeout: 20_000 })

      // The next team with a free roster slot outbids by 1.
      let bidder = -1
      for (let k = 1; k < PLAYERS && bidder < 0; k++) { const c = (nominator + k) % PLAYERS; if (won[c] < PICKS_PER_TEAM) bidder = c }
      // With no eligible bidder the nominator's opening bid stands.
      let winner = nominator
      let price = startingBid
      // Once, after the reload: a player who is not bidding, and is not the one who reloaded,
      // loses its network before the bid and gets it back after. The nominator when possible.
      const offIdx = !offlineDone && reloadedIdx >= 0 && bidder >= 0 ? [nominator, ...pages.keys()].find((c) => c !== bidder && c !== reloadedIdx) ?? -1 : -1
      const offline = offIdx >= 0 ? pages[offIdx] : null
      const errorsBeforeOffline = errors.length
      if (offline) await network[offIdx].cut()
      if (bidder >= 0) {
        price = startingBid + 1
        await pages[bidder].locator(`button[title="Bid ${price} pts"]`).click()
        await pages[bidder].getByRole('button', { name: /^BID$/ }).click()
        winner = bidder
        // The new high bid reaches every screen live.
        for (const [j, p] of pages.entries()) {
          if (p !== offline) await expect(p.locator(`button[title="Bid ${price + 1} pts"]`), `p${j + 1} sees the $${price} bid`).toBeVisible({ timeout: 15_000 })
        }
        console.log(`[bid] p${bidder + 1} bid $${price} on ${name}`)
      }
      if (offline) {
        await offline.waitForTimeout(4_000)
        // The outage was real: the bid did not reach this screen.
        await expect(offline.locator(`button[title="Bid ${price + 1} pts"]`), `p${offIdx + 1} is offline and has not seen the bid`).toBeHidden()
        await network[offIdx].restore()
        const back = Date.now()
        await expect(offline.locator(`button[title="Bid ${price + 1} pts"]`), `p${offIdx + 1} shows the $${price} bid after coming back online`).toBeVisible({ timeout: 15_000 })
        offlineDone = true
        // Every private channel the room uses comes back, not only the auction one.
        for (const topic of ['draft:<draft>', 'auction-live:<draft>', 'wishlist_<draft>']) {
          await expect.poll(() => network[offIdx].rejoined(), { message: `p${offIdx + 1} rejoins ${topic} after coming back`, timeout: 45_000 }).toContain(topic)
        }
        console.log(`[offline] p${offIdx + 1} rejoined: ${network[offIdx].rejoined().join(', ')}`)
        console.log(`[offline] p${offIdx + 1}${offIdx === nominator ? ' (nominator)' : ''} was offline across the bid in auction ${n}; showed $${price} ${Date.now() - back} ms after coming back`)
        // Only this page's errors from the offline window, and only the listed kinds, are dropped.
        const during = errors.splice(errorsBeforeOffline)
        for (const e of during) {
          const why = e.startsWith(`p${offIdx + 1} `) ? OFFLINE_NOISE.find((re) => re.test(e)) : undefined
          if (why) offlineExcluded.set(String(why), (offlineExcluded.get(String(why)) ?? 0) + 1)
          else errors.push(e)
        }
      }

      // Auction 1: a player who did not nominate reloads while the lot is live.
      if (n === 1 && bidder >= 0) {
        const r = (nominator + PLAYERS - 1) % PLAYERS
        reloadedIdx = r
        const reloaded = Date.now()
        await pages[r].reload()
        pageReloaded(pages[r])
        let seen = ''
        await expect.poll(async () => {
          const lots = await Promise.all(pages.map(readLot))
          seen = lots.map((l, j) => `p${j + 1}: ${l ? `${l.name} ${l.bid} ${l.secs}s` : 'no auction'}`).join(' ; ')
          const mine = lots[r]
          return !!mine && lots.every((l) => !!l && l.name === mine.name && l.bid === mine.bid && Math.abs(l.secs - mine.secs) <= 2) && mine.bid === `${price} pts` ? 'same' : seen
        }, { timeout: 15_000, intervals: [500], message: `p${r + 1} reloaded mid-auction and shows the same lot, bid and time left as the others` }).toBe('same')
        console.log(`[reload] p${r + 1} reloaded mid-auction; ${Date.now() - reloaded} ms later all screens agree (${seen})`)
      }

      // Nobody clicks again: the clock runs out and the server resolves the auction on every screen.
      for (const [j, p] of pages.entries()) await expect(p.getByPlaceholder('Custom bid'), `p${j + 1}: auction for ${name} resolved at timer 0`).toBeHidden({ timeout: 90_000 })

      won[winner]++
      spent[winner] += price
      const team = `Team P${winner + 1}`
      // The Teams view and pick feed are live-room panels: the last auction replaces them with the results screen.
      if (!(await isComplete())) {
        for (const [j, p] of pages.entries()) {
          await expect.poll(() => shownBudget(p, team), { timeout: 20_000, message: `p${j + 1} shows ${team} budget after winning ${name}` }).toBe(BUDGET - spent[winner])
          await expect(p.getByRole('region', { name: 'Pick feed' }).getByText(name, { exact: true }).first(), `p${j + 1} pick feed lists ${name}`).toBeAttached({ timeout: 20_000 })
        }
      }
      console.log(`[sold] ${name} to p${winner + 1} for $${price}${bidder < 0 ? ' (no other team could bid)' : ''}; budget left $${BUDGET - spent[winner]}`)
    }

    for (const p of pages) await expect(p.getByText(/Draft Complete/i).first(), 'every player sees the draft complete').toBeVisible({ timeout: 60_000 })
    expect(reloadedIdx >= 0 && offlineDone, 'the reload and the offline window both ran').toBe(true)
    expect(won, 'every team filled its roster').toEqual(pages.map(() => PICKS_PER_TEAM))
    console.log(`[done] auction draft complete; picks won per player: ${won.join(', ')}`)
    for (const [why, count] of offlineExcluded) console.log(`[offline] excluded ${count} x ${why}`)
    printErrors(errors)
    expect(errors, 'console errors, page errors and HTTP >= 400 on any screen').toEqual([])
    await shot(host, `auction-${PLAYERS}-complete`)
    await deleteDraftFromDashboard(host, code)
    createdCode = null
    console.log('[delete] ok')
  } catch (e) {
    for (const [j, p] of pages.entries()) await shot(p, `err-auction-p${j + 1}`)
    printErrors(errors)
    throw e
  } finally {
    if (createdCode) await deleteDraftFromDashboard(host, createdCode).catch((e) => console.log(`[cleanup] could not delete ${createdCode}: ${e}`))
  }
})

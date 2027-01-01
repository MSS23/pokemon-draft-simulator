import { test, type Page } from '@playwright/test'
import { appendFileSync } from 'node:fs'
import { blockRemote, stubClerk } from './gate-page'
import { mockDraft, ROOM } from './draft-fixture'
import { LEAGUE_ID, MY_TEAM, NEXT_MATCH, mockLeague } from './league-fixture'

// Load times on a slow phone. Measures only, so it runs on request:
//   PERF=1 (optional PERF_RUNS, PERF_ONLY=league,room and PERF_OUT=file) with this file in the gate config.
// Network 1.6 Mbit/s and 150 ms, CPU 4 times slower, every database reply 150 ms late.
test.skip(!process.env.PERF, 'set PERF=1 to measure')
const RUNS = Number(process.env.PERF_RUNS ?? 3)
const ONLY = process.env.PERF_ONLY?.split(',')
const LEAGUE = `/league/${LEAGUE_ID}`
const league = (page: Page) => mockLeague(page, { signedIn: true })
const none = async () => {}
/** A completed draft: four teams of two. */
const finished = (page: Page) => mockDraft(page, { status: 'completed', drafted: [
  ['445', 'Garchomp'], ['700', 'Sylveon'], ['94', 'Gengar'], ['149', 'Dragonite'], ['248', 'Tyranitar'], ['59', 'Arcanine'], ['130', 'Gyarados'], ['143', 'Snorlax'],
].map(([id, name]) => ({ id, name, cost: 10 })) })
/** `ready` is what the visitor came for. */
const SCREENS: { name: string; path: string; ready: string; mock: (page: Page) => Promise<unknown>; signedIn?: boolean }[] = [
  { name: 'home', path: '/', ready: 'h1', mock: none },
  { name: 'about', path: '/about', ready: 'h1', mock: none },
  { name: 'formats', path: '/formats/vgc-reg-md', ready: 'h1', mock: none },
  { name: 'demo', path: '/demo/pallet-town', ready: 'table, [data-vs-banner], h2', mock: none },
  { name: 'mock-quick', path: '/mock-draft?quick=1', ready: 'text=/^Your pick$/', mock: none },
  { name: 'league-home', path: LEAGUE, ready: '[data-vs-banner]', mock: league, signedIn: true },
  { name: 'league-teams', path: `${LEAGUE}/teams`, ready: '[data-slant-roster]', mock: league, signedIn: true },
  { name: 'league-team', path: `${LEAGUE}/team/${MY_TEAM}`, ready: '[data-slant-roster]', mock: league, signedIn: true },
  { name: 'league-matchup', path: `${LEAGUE}/matchup/${NEXT_MATCH}`, ready: '[data-vs-banner]', mock: league, signedIn: true },
  { name: 'league-prep', path: `${LEAGUE}/prep`, ready: '[role=tab]', mock: league, signedIn: true },
  { name: 'league-free-agents', path: `${LEAGUE}/free-agents`, ready: 'h2', mock: league, signedIn: true },
  { name: 'room', path: `/draft/${ROOM}`, ready: '[data-connection="live"]', mock: mockDraft },
  { name: 'spectate', path: `/spectate/${ROOM}`, ready: '[role=article]', mock: mockDraft },
  { name: 'draft-prep', path: `/draft/${ROOM}/prep`, ready: '[role=tab]', mock: finished },
  { name: 'draft-results', path: `/draft/${ROOM}/results`, ready: 'h1:has-text("Draft Recap")', mock: finished },
  { name: 'watch-drafts', path: '/watch-drafts', ready: 'button:text-is("Spectate")', mock: mockDraft },
  { name: 'lobby', path: '/lobby', ready: 'main >> text=Gate draft', mock: mockDraft },
]
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

for (const { name, path, ready, mock, signedIn } of SCREENS.filter((s) => !ONLY || ONLY.some((o) => s.name.includes(o)))) {
  test(`perf ${name}`, async ({ browser, baseURL }) => {
    test.setTimeout(RUNS * 90_000)
    const rows: Record<string, number>[] = []
    for (let run = 0; run < RUNS; run++) {
      const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
      const page = await context.newPage()
      // Clerk answers: blocked, every first read would wait out the 5 s limit, which no normal visitor does.
      await stubClerk(page, signedIn ? 'misty' : null)
      // What Clerk's server leaves with everybody who was here before and is signed out.
      if (!signedIn) await context.addCookies([{ name: '__client_uat', value: '0', url: baseURL! }])
      await blockRemote(page, baseURL)
      await mock(page)
      let reads = 0
      const seen = new Map<string, number>()
      await page.route('http://127.0.0.1:9/rest/v1/**', async (route) => {
        if (route.request().method() !== 'OPTIONS') { reads++; const key = route.request().method() + route.request().url(); seen.set(key, (seen.get(key) ?? 0) + 1) }
        await new Promise((done) => setTimeout(done, 150))
        await route.fallback()
      })
      const cdp = await context.newCDPSession(page)
      await cdp.send('Network.enable')
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 })
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
      await page.addInitScript(() => {
        const perf = { lcp: 0, fcp: 0, tbt: 0, cls: 0 }
        Object.assign(window, { __perf: perf })
        new PerformanceObserver((l) => { for (const e of l.getEntries()) perf.lcp = e.startTime }).observe({ type: 'largest-contentful-paint', buffered: true })
        new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === 'first-contentful-paint') perf.fcp = e.startTime }).observe({ type: 'paint', buffered: true })
        new PerformanceObserver((l) => { for (const e of l.getEntries()) perf.tbt += Math.max(0, e.duration - 50) }).observe({ type: 'longtask', buffered: true })
        new PerformanceObserver((l) => { for (const e of l.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!e.hadRecentInput) perf.cls += e.value }).observe({ type: 'layout-shift', buffered: true })
      })
      const start = Date.now()
      await page.goto(path, { waitUntil: 'commit' })
      const shown = await page.locator(ready).first().waitFor({ state: 'visible', timeout: 45_000 }).then(() => Date.now() - start, () => NaN)
      await page.waitForTimeout(4000)
      rows.push(await page.evaluate(({ shown, reads, twice }) => {
        const files = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
        const kb = (test: (f: PerformanceResourceTiming) => boolean) => Math.round(files.filter(test).reduce((a, f) => a + f.encodedBodySize, 0) / 1024)
        const p = (window as unknown as { __perf: Record<string, number> }).__perf
        return { ready: shown, fcp: Math.round(p.fcp), lcp: Math.round(p.lcp), tbt: Math.round(p.tbt), cls: Math.round(p.cls * 1000) / 1000, jsKB: kb((f) => f.name.includes('.js')), dataKB: kb((f) => f.name.includes('/data/')), reads, twice }
      }, { shown, reads, twice: [...seen.values()].reduce((a, n) => a + n - 1, 0) }))
      await context.close()
    }
    const result = Object.fromEntries(Object.keys(rows[0]).map((key) => [key, median(rows.map((row) => row[key]))]))
    const line = `${name.padEnd(20)} ${Object.entries(result).map(([key, value]) => `${key} ${value}`).join('  ')}`
    console.log(line)
    if (process.env.PERF_OUT) appendFileSync(process.env.PERF_OUT, line + '\n')
  })
}

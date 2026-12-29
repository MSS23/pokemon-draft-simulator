import { test, expect, type BrowserContext, type Request } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { signInPlayers } from './helpers'

/**
 * Signed in as e2e_p1, loads every route at two viewports in light and dark
 * mode and fails on any console error, page error, HTTP >= 400, failed
 * request, horizontal overflow, broken image, unnamed or dead button or link, leaked
 * "undefined" / "NaN" / "[object Object]" text and (dark mode) text below 3:1
 * contrast. Local run: docs/LOCAL_E2E.md. Last line:
 *   [sweep] routes=<n> views=<n> findings=<n> contrast_resolved=<n> contrast_unresolved=<n>
 * It saves a full-page screenshot of every view to test-results/route-sweep/.
 */

const SECRET = process.env.E2E_CLERK_SECRET_KEY ?? ''
const LEAGUE_ID = process.env.E2E_LEAGUE_ID ?? '6c71ddc9-913c-449a-8fbb-6a5e61a78d51'
const THEME_KEY = 'pokemon-draft-theme' // ThemeProvider storageKey (src/app/layout.tsx)
const SHOTS = path.resolve(process.env.E2E_SWEEP_DIR ?? 'test-results/route-sweep')

const STATIC_ROUTES = [
  '/', '/dashboard', '/admin', '/my-drafts', '/history', '/profile', '/settings', '/create-draft', '/create-tournament',
  '/join-draft', '/join-tournament', '/lobby', '/watch-drafts', '/spectate', '/formats', '/formats/vgc-reg-md',
  '/guides/how-to-run-a-pokemon-draft-league', '/mock-draft', '/start-league', '/demo/pallet-town', '/demo/pallet-town/schedule',
  '/demo/pallet-town/teams', '/demo/pallet-town/prep', '/demo/pallet-town/bracket', '/demo/pallet-town/recap', '/about', '/feedback', '/terms', '/privacy',
]
const VIEWPORTS = [{ width: 375, height: 812 }, { width: 1440, height: 900 }]
const THEMES = ['light', 'dark'] as const

test.skip(!SECRET, 'E2E_CLERK_SECRET_KEY not set')
test.skip(!!SECRET && !SECRET.startsWith('sk_test_'), 'E2E_CLERK_SECRET_KEY must be a Clerk development key (sk_test_)')
test.setTimeout(8 * 60_000)

/** Reads the LOCAL Supabase REST API with the local service key from .env.local. Refuses any non-local URL. */
function localDb() {
  const env = fs.existsSync('.env.local') ? fs.readFileSync('.env.local', 'utf8') : ''
  const val = (k: string) => (env.match(new RegExp(`^${k}=(.*)$`, 'm'))?.[1] ?? '').trim().replace(/^"|"$/g, '')
  const url = val('NEXT_PUBLIC_SUPABASE_URL')
  const key = val('SUPABASE_SERVICE_ROLE_KEY')
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url) || !key) return null
  return async (query: string): Promise<Record<string, unknown>[]> => {
    const res = await fetch(`${url}/rest/v1/${query}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
    return res.ok ? res.json() : []
  }
}

/** League, matchup, tournament, match and results routes, looked up at run time. */
async function dynamicRoutes(userId: string): Promise<string[]> {
  const db = localDb()
  if (!db) {
    console.log('[skip] league / tournament / match / results routes: .env.local has no local Supabase URL and service key')
    return []
  }
  const routes: string[] = [`/player/${userId}`]
  const skip = (what: string) => console.log(`[skip] ${what}: none in the local database`)

  let [league] = await db(`leagues?id=eq.${LEAGUE_ID}&select=id,draft_id`)
  if (!league) [league] = await db('leagues?league_type=neq.knockout&select=id,draft_id&order=created_at.desc&limit=1')
  if (league) {
    const base = `/league/${league.id}`
    routes.push(base, ...['schedule', 'rankings', 'stats', 'trades', 'free-agents', 'weekly-results', 'admin', 'prep'].map((p) => `${base}/${p}`))
    const matches = await db(`matches?league_id=eq.${league.id}&select=id,status,home_team_id`)
    const match = matches.find((m) => m.status === 'completed') ?? matches[0]
    if (match) {
      const matchup = `${base}/matchup/${match.id}`
      routes.push(matchup, `${matchup}/score`, `${matchup}/report`, `${base}/team/${match.home_team_id}`)
    }
    else skip('league matchup')
  } else skip('league')

  // A tournament this account hosts, so the private placeholder draft is readable.
  const tournaments = await db(`leagues?league_type=eq.knockout&select=id,drafts!inner(host_id)&drafts.host_id=eq.${userId}&order=created_at.desc&limit=1`)
  if (tournaments[0]) {
    routes.push(`/tournament/${tournaments[0].id}`)
    const [m] = await db(`matches?league_id=eq.${tournaments[0].id}&select=id&order=created_at.desc&limit=1`)
    if (m) routes.push(`/match/${m.id}`)
    else skip('tournament match')
  } else skip('tournament (and its match)')

  const drafts = await db('drafts?status=eq.completed&deleted_at=is.null&select=id,room_code,settings,host_id&order=created_at.desc&limit=50')
  const real = drafts.filter((d) => !(d.settings as { tournamentOnly?: boolean } | null)?.tournamentOnly)
  const done = real.find((d) => d.id === league?.draft_id) ?? real.find((d) => d.host_id === userId)
  if (done) {
    const draft = `/draft/${String(done.room_code).toLowerCase()}`
    routes.push(draft, `${draft}/results`, `${draft}/prep`, `${draft}/discord`)
  }
  else skip('completed draft results')
  const [room] = await db('drafts?is_public=eq.true&deleted_at=is.null&select=room_code&order=created_at.desc&limit=1')
  if (room) {
    const watch = `/spectate/${String(room.room_code).toLowerCase()}`
    routes.push(watch, `${watch}/broadcast`)
  } else skip('public room and broadcast')
  return routes
}

/**
 * Failed requests that are not findings. Every rule needs net::ERR_ABORTED (the browser
 * cancelled the request itself; a refused, reset or timed-out request is always reported):
 *  1. Next.js RSC fetches (`_rsc=` query): router prefetches are cancelled when the page
 *     moves on or the link leaves the viewport.
 *  2. Clerk requests (clerk.accounts.dev / clerk.com hosts, img.clerk.com avatars):
 *     clerk-js cancels its own in-flight token and avatar requests when it re-syncs.
 *  3. HEAD requests whose response had ALREADY arrived with a status below 400. Chromium
 *     reports every PostgREST count query (`head: true`) this way after delivering the
 *     200 and its Content-Range to the page; the app has its answer.
 */
async function ignoredFailure(req: Request): Promise<string | null> {
  if (req.failure()?.errorText !== 'net::ERR_ABORTED') return null
  const url = new URL(req.url())
  if (url.searchParams.has('_rsc')) return 'aborted RSC prefetch'
  if (/(^|\.)clerk\.(accounts\.dev|com)$/.test(url.hostname)) return 'aborted Clerk request'
  if (req.method() === 'HEAD') {
    const res = await req.response().catch(() => null)
    if (res && res.status() < 400) return 'HEAD count query reported aborted after its 2xx response'
  }
  return null
}

type DomReport = { dark: boolean; overflow: number; findings: string[]; contrastChecked: number; contrastBlurred: number; unresolved: Record<string, number> }

/** Runs in the page. Contrast is only reported where the background can be resolved (see docs/LOCAL_E2E.md). */
function domChecks(wantContrast: boolean): DomReport {
  const findings: string[] = []
  const clip = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 60)
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect()
    return r.width >= 1 && r.height >= 1 && el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
  }
  const hint = (el: Element) => `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${typeof el.className === 'string' && el.className ? `.${el.className.split(/\s+/).slice(0, 3).join('.')}` : ''}>`

  for (const img of Array.from(document.images)) {
    if (img.complete && img.naturalWidth === 0 && (img.currentSrc || img.src)) findings.push(`broken image: ${(img.currentSrc || img.src).slice(0, 140)} alt="${img.alt}"`)
  }

  const nameOf = (el: Element): string => {
    const labelled = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim()
    if (labelled) return labelled
    const own = el.getAttribute('aria-label')?.trim() || (el as HTMLElement).innerText?.trim() || el.textContent?.trim()
    if (own) return own
    for (const d of Array.from(el.querySelectorAll('img, svg, [aria-label], [title]'))) {
      const n = d.getAttribute('alt')?.trim() || d.getAttribute('aria-label')?.trim() || d.getAttribute('title')?.trim() || d.querySelector('title')?.textContent?.trim()
      if (n) return n
    }
    const label = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent?.trim() : ''
    return label || el.getAttribute('title')?.trim() || (el as HTMLInputElement).value?.trim() || ''
  }
  for (const el of Array.from(document.querySelectorAll('button, a[href], [role="button"], [role="link"], input[type="button"], input[type="submit"]'))) {
    if (!shown(el) || el.closest('[aria-hidden="true"], [inert]')) continue
    if (!nameOf(el)) findings.push(`no accessible name: ${hint(el)}${el.getAttribute('href') ? ` href=${el.getAttribute('href')}` : ''}`)
    // Dead control: an enabled button that nothing listens to, or a link that goes nowhere.
    if (el.matches(':disabled, [aria-disabled="true"]')) continue
    const handled = (node: Element | null): boolean => {
      for (let a = node; a && a !== document.body; a = a.parentElement) {
        const key = Object.keys(a).find((k) => k.startsWith('__reactProps$'))
        const props = key ? (a as unknown as Record<string, Record<string, unknown>>)[key] : {}
        if (['onClick', 'onPointerDown', 'onMouseDown', 'onKeyDown', 'onSelect'].some((h) => typeof props[h] === 'function')) return true
      }
      return false
    }
    const href = el.getAttribute('href')
    if (el.tagName === 'A') {
      if ((href === '' || href === '#') && !handled(el)) findings.push(`dead link: "${clip(nameOf(el))}" ${hint(el)} href="${href}"`)
    } else if (!handled(el) && !el.closest('a[href], label, summary') && !((el as HTMLButtonElement).form && (el as HTMLButtonElement).type !== 'button')) {
      findings.push(`dead button: "${clip(nameOf(el))}" ${hint(el)}`)
    }
  }

  const rgba = (() => {
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    return (color: string): [number, number, number, number] => {
      c.clearRect(0, 0, 1, 1); c.fillStyle = '#000'; c.fillStyle = color; c.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data
      return [r, g, b, a / 255]
    }
  })()
  const lum = ([r, g, b]: number[]) => {
    const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  type RGBA = [number, number, number, number]
  /** `top` painted over `base`, both possibly see-through. */
  const over = (top: RGBA, base: RGBA): RGBA => {
    const a = top[3] + base[3] * (1 - top[3])
    if (a === 0) return [0, 0, 0, 0]
    const ch = (i: number) => (top[i] * top[3] + base[i] * base[3] * (1 - top[3])) / a
    return [ch(0), ch(1), ch(2), a]
  }
  /** Colour stops of a computed background-image: [] for none, null when it is (or has) an image. */
  const stops = (image: string): RGBA[] | null => {
    if (image === 'none') return []
    if (/url\(|image-set\(|element\(/.test(image)) return null
    const found = image.match(/(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\)/g)
    return found?.length ? found.map(rgba) : null
  }
  /** A gradient is judged by its darkest, lightest and most see-through stop. */
  const extremes = (cs: RGBA[]): RGBA[] => {
    const byLum = [...cs].sort((p, q) => lum(p) - lum(q))
    const clearest = [...cs].sort((p, q) => p[3] - q[3])[0]
    return [...new Set([byLum[0], byLum[byLum.length - 1], clearest])]
  }
  let contrastChecked = 0
  let contrastBlurred = 0
  const unresolved: Record<string, number> = {}
  const seen = new Set<string>()

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent ?? ''
    const el = node.parentElement
    if (!text.trim() || !el || el.closest('script, style, noscript, textarea, template') || !shown(el)) continue
    const bad = text.match(/\bundefined\b|\bNaN\b|\[object Object\]/)
    if (bad) findings.push(`leaked "${bad[0]}" in text: "${clip(text)}" ${hint(el)}`)
    if (!wantContrast) continue

    // Contrast: only text whose centre is on screen and is the top painted thing there.
    const range = document.createRange(); range.selectNodeContents(node)
    const rect = range.getClientRects()[0]
    if (!rect || rect.width < 2 || rect.height < 2) continue
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
    const stack = document.elementsFromPoint(x, y)
    if (stack[0] !== el || el.closest(':disabled, [aria-disabled="true"]')) continue
    const cs = getComputedStyle(el)
    const clipText = cs.backgroundClip.includes('text')
    const fill = rgba(cs.webkitTextFillColor || cs.color)
    // Gradient-clipped text: the ink is the gradient itself.
    const inks: RGBA[] = fill[3] > 0 ? [fill] : clipText ? extremes(stops(cs.backgroundImage) ?? []).filter(Boolean) : []
    let why = inks.length ? '' : 'transparent or image-filled text'
    // Group opacity on the text or an ancestor fades its ink and its backgrounds together.
    const pending: [Element, number][] = []
    for (let a: Element | null = el; a && !why; a = a.parentElement) {
      const s = getComputedStyle(a)
      if (s.filter !== 'none' || s.mixBlendMode !== 'normal') why = 'filter or blend mode'
      if (Number(s.opacity) < 1) pending.push([a, Number(s.opacity)])
    }
    // One world per gradient stop tried: the paint stack under the text, top first, until every world is opaque.
    let worlds = inks.map((ink) => ({ ink, bg: [0, 0, 0, 0] as RGBA }))
    const fade = (o: number) => { for (const w of worlds) { w.ink = [w.ink[0], w.ink[1], w.ink[2], w.ink[3] * o]; w.bg = [w.bg[0], w.bg[1], w.bg[2], w.bg[3] * o] } }
    let done = false
    let blurred = false
    for (const under of stack) {
      if (why || done) break
      while (pending.length && pending[0][0] !== under && !pending[0][0].contains(under)) fade(pending.shift()![1])
      const s = getComputedStyle(under)
      // A blur over flat colours is those colours, so the walk goes on; what scrolls under it is not seen.
      if (s.backdropFilter !== 'none') {
        if (!/^(blur\([^)]*\)\s*)+$/.test(s.backdropFilter)) { why = 'backdrop filter other than blur'; break }
        blurred = true
      }
      if (/^(IMG|CANVAS|VIDEO|PICTURE)$/.test(under.tagName) || under instanceof SVGElement) { why = 'image, svg or canvas behind'; break }
      // Opacity of an element behind the text (and of its ancestors that do not hold the text).
      let own = 1
      for (let a: Element | null = under; a && !a.contains(el); a = a.parentElement) own *= Number(getComputedStyle(a).opacity)
      const layers: RGBA[][] = []
      if (!(under === el && clipText)) {
        const gradient = stops(s.backgroundImage)
        if (gradient === null) { why = 'background image'; break }
        if (gradient.length) layers.push(extremes(gradient))
        const colour = rgba(s.backgroundColor)
        if (colour[3] > 0) layers.push([colour])
      }
      for (const options of layers) {
        worlds = worlds.flatMap((w) => options.map((c) => {
          const layer: RGBA = [c[0], c[1], c[2], c[3] * own]
          return { ink: over(w.ink, layer), bg: over(w.bg, layer) }
        }))
      }
      if (worlds.length > 27) { why = 'more than three gradients stacked'; break }
      if (pending.length && pending[0][0] === under) fade(pending.shift()![1])
      done = pending.length === 0 && worlds.every((w) => w.bg[3] >= 0.999)
    }
    if (!why && !done) why = 'no opaque background found'
    if (why) { unresolved[why] = (unresolved[why] ?? 0) + 1; continue }
    const ratioOf = (w: { ink: RGBA; bg: RGBA }) => {
      const [hi, lo] = [lum(w.ink), lum(w.bg)].sort((p, q) => q - p)
      return (hi + 0.05) / (lo + 0.05)
    }
    const worst = worlds.reduce((p, q) => (ratioOf(q) < ratioOf(p) ? q : p))
    const ratio = ratioOf(worst)
    contrastChecked++
    if (blurred) contrastBlurred++
    if (ratio < 3) {
      const line = `contrast ${ratio.toFixed(2)}:1 "${clip(text)}" ${cs.color} on rgb(${worst.bg.slice(0, 3).map(Math.round).join(', ')})${worlds.length > 1 ? ' (worst gradient stop)' : ''} ${hint(el)}`
      if (!seen.has(line)) { seen.add(line); findings.push(line) }
    }
  }
  return {
    dark: document.documentElement.classList.contains('dark'),
    overflow: document.documentElement.scrollWidth - innerWidth,
    findings,
    contrastChecked,
    contrastBlurred,
    unresolved,
  }
}

test('every route is clean at phone and desktop width, light and dark', async ({ browser }) => {
  const { pages } = await signInPlayers(browser, 1, SECRET)
  const p1 = pages[0]
  const userId = await (await p1.waitForFunction(() => (window as unknown as { Clerk?: { user?: { id: string } } }).Clerk?.user?.id, null, { timeout: 30_000 })).jsonValue() as string
  const routes = [...STATIC_ROUTES, ...(await dynamicRoutes(userId))]
  const storageState = await p1.context().storageState()
  await p1.context().close()
  fs.mkdirSync(SHOTS, { recursive: true })

  // finding text -> views it was seen in
  const found = new Map<string, string[]>()
  const ignored = new Map<string, number>()
  let views = 0
  let checked = 0
  let blurred = 0
  const unresolved = new Map<string, number>()

  const sweep = async (ctx: BrowserContext, view: string, theme: string, width: number) => {
    for (const route of routes) {
      const add = (what: string) => found.set(`${route} ${what}`, [...(found.get(`${route} ${what}`) ?? []), view])
      const page = await ctx.newPage()
      page.on('pageerror', (e) => add(`page error: ${String(e.message).slice(0, 200)}`))
      page.on('console', (m) => {
        // "Failed to load resource" repeats a response or failed request that is recorded below with its URL.
        if (m.type() === 'error' && !m.text().startsWith('Failed to load resource:')) add(`console error: ${m.text().slice(0, 200)}`)
      })
      page.on('response', (r) => { if (r.status() >= 400) add(`http ${r.status()}: ${r.request().method()} ${r.url().split('?')[0].slice(0, 160)}`) })
      const failures: Promise<void>[] = []
      page.on('requestfailed', (r) => {
        failures.push(ignoredFailure(r).then((why) => {
          if (why) ignored.set(why, (ignored.get(why) ?? 0) + 1)
          else add(`request failed (${r.failure()?.errorText}): ${r.method()} ${r.url().split('?')[0].slice(0, 160)}`)
        }))
      })
      try {
        await page.goto(route, { waitUntil: 'domcontentloaded', timeout: 30_000 })
        await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {})
        if (route.startsWith('/spectate/') && await page.getByText('Draft room not found', { exact: true }).count()) {
          add('public room could not be opened')
        }
        const report: DomReport = { dark: false, overflow: 0, findings: [], contrastChecked: 0, contrastBlurred: 0, unresolved: {} }
        // One screen at a time down the page: lazy images load, and contrast reads what is painted on screen.
        for (let step = 0; step < 12; step++) {
          const part = await page.evaluate(domChecks, theme === 'dark')
          Object.assign(report, { dark: part.dark, overflow: Math.max(report.overflow, part.overflow) })
          report.findings.push(...part.findings)
          report.contrastChecked += part.contrastChecked
          report.contrastBlurred += part.contrastBlurred
          for (const [why, n] of Object.entries(part.unresolved)) unresolved.set(why, (unresolved.get(why) ?? 0) + n)
          const more = await page.evaluate(() => {
            const before = scrollY
            scrollBy(0, innerHeight)
            return scrollY > before
          })
          if (!more) break
          await page.waitForTimeout(150)
        }
        await page.evaluate(() => scrollTo(0, 0))
        await page.waitForLoadState('networkidle', { timeout: 4_000 }).catch(() => {})
        for (const f of new Set([...report.findings, ...(await page.evaluate(domChecks, false)).findings])) add(f)
        if (report.overflow > 1) add(`horizontal overflow: ${report.overflow}px`)
        if (report.dark !== (theme === 'dark')) add(`theme ${theme} not applied to <html>`)
        checked += report.contrastChecked
        blurred += report.contrastBlurred
        // Full page, every view: what the contrast check cannot resolve is reviewed by eye.
        await page.screenshot({ path: path.join(SHOTS, `${theme}-${width}${route.replace(/[^a-z0-9]+/gi, '_')}.png`), fullPage: true }).catch(() => {})
      } catch (e) {
        add(`did not load: ${String(e).slice(0, 160)}`)
      }
      views++
      page.removeAllListeners()
      await Promise.all(failures)
      await page.close()
    }
  }

  // One context per viewport and theme, all four at once.
  await Promise.all(VIEWPORTS.flatMap((viewport) => THEMES.map(async (theme) => {
    const ctx = await browser.newContext({ storageState, viewport, colorScheme: theme })
    await ctx.addInitScript(([key, value]) => {
      localStorage.setItem(key, value)
      localStorage.setItem('tour:completed', '1')
      localStorage.setItem('draft-tour-completed', '1')
    }, [THEME_KEY, theme] as const)
    await sweep(ctx, `${viewport.width}/${theme}`, theme, viewport.width)
    await ctx.close()
  })))

  for (const [why, n] of ignored) console.log(`[ignored] ${n} x ${why}`)
  const skipped = [...unresolved.values()].reduce((p, q) => p + q, 0)
  for (const [why, n] of [...unresolved].sort((p, q) => q[1] - p[1])) console.log(`[unresolved] ${n} x ${why}`)
  console.log(`[contrast] ${blurred} of the resolved text nodes are on a blurred backdrop and were judged by the flat colours behind it`)
  for (const [what, where] of [...found].sort()) console.log(`[finding] ${what} [${[...new Set(where)].join(' ')}]`)
  console.log(`[sweep] routes=${routes.length} views=${views} findings=${found.size} contrast_resolved=${checked} contrast_unresolved=${skipped}`)
  expect(found.size, 'findings (one [finding] line each above)').toBe(0)
})

test('a phone player can preview and apply a spread in the team builder', async ({ browser, baseURL }, info) => {
  expect(baseURL).toMatch(/^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/)
  const db = localDb()
  test.skip(!db, 'Requires local Supabase')
  const [league] = await db!(`leagues?id=eq.${LEAGUE_ID}&select=id`)
  test.skip(!league, 'Set E2E_LEAGUE_ID to a local league with picks')
  const { pages: [page] } = await signInPlayers(browser, 1, SECRET)
  try {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/league/${league.id}/prep?tab=build`)
    await page.getByRole('button', { name: /^Bring / }).first().click({ timeout: 30_000 })
    const editor = page.locator('[data-set-editor]').first()
    const expand = editor.locator('button[aria-expanded]').first()
    if (await expand.getAttribute('aria-expanded') === 'false') await expand.click()
    const toggle = editor.getByRole('button', { name: /converter/ })
    await toggle.click()
    const sp = await editor.getByRole('button', { name: 'SP → EVs' }).getAttribute('aria-pressed') === 'true'
    await editor.getByRole('button', { name: sp ? 'EVs → SP' : 'SP → EVs' }).click()
    for (const [stat, n] of [['HP', 1], ['Atk', 32], ['Spe', 32]] as const) {
      await editor.getByLabel(`Convert ${stat} ${sp ? 'EVs' : 'SP'}`).fill(String(sp ? n * 8 - 4 : n))
    }
    await expect(editor.getByText('65/66 SP')).toBeVisible()
    await expect(editor.getByText('508/510 EVs')).toBeVisible()
    await toggle.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - 124))
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    await page.screenshot({ path: info.outputPath('converter-390.png'), animations: 'disabled' })
    await editor.getByRole('button', { name: sp ? 'Apply SP' : 'Apply EVs' }).click()
    await expect(editor.locator('[data-invest-total]')).toHaveText(sp ? '65/66' : '508/510')
    await page.reload()
    await expect(editor).toBeVisible()
    if (await expand.getAttribute('aria-expanded') === 'false') await expand.click()
    await expect(editor.locator('[data-invest-total]')).toHaveText(sp ? '65/66' : '508/510')
    await page.getByRole('button', { name: /Export paste/ }).click()
    const exported = page.getByLabel('Exported team')
    if (sp) {
      await expect(exported).toHaveValue(/SPs: 1 HP \/ 32 Atk \/ 32 Spe/)
      await page.getByRole('button', { name: 'Showdown EVs', exact: true }).click()
    }
    await expect(exported).toHaveValue(/EVs: 4 HP \/ 252 Atk \/ 252 Spe/)
  } finally {
    await page.context().close()
  }
})

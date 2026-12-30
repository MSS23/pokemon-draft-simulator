import { test, expect, type Locator, type Page } from '@playwright/test'
import { blockRemote } from './gate-page'
import { LEAGUE_ID, NEXT_MATCH, PLAYED_MATCH, mockLeague } from './league-fixture'

const WIDTHS = [390, 768, 1024, 1280, 1440, 1920]
const LEAGUE = `/league/${LEAGUE_ID}`
const TABS = ['Home', 'Matches', 'Teams', 'My team', 'Moves']
// The app waits up to 5 s for Clerk, which is blocked here, before its first database read.
const LOADED = { timeout: 15_000 }

const banner = (page: Page) => page.locator('[data-vs-banner]').first()
const SCREENS = [
  { name: 'home', path: '/', ready: (page: Page) => page.getByRole('heading', { level: 1 }) },
  { name: 'lobby', path: '/lobby', ready: (page: Page) => page.getByRole('heading', { level: 1 }) },
  { name: 'league-home', path: LEAGUE, ready: banner },
  { name: 'league-schedule', path: `${LEAGUE}/schedule`, ready: (page: Page) => page.getByRole('button', { name: 'Lagoon Lancers vs Ember Knights' }) },
  { name: 'league-teams', path: `${LEAGUE}/teams`, ready: (page: Page) => page.locator('[data-slant-panel]').first() },
  { name: 'league-my-team', path: `${LEAGUE}/team/team-0`, ready: (page: Page) => page.getByRole('heading', { name: 'Lagoon Lancers' }).first() },
  { name: 'league-stats', path: `${LEAGUE}/stats`, ready: (page: Page) => page.getByRole('heading', { name: 'Season leaders' }) },
  { name: 'league-rankings', path: `${LEAGUE}/rankings`, ready: (page: Page) => page.getByRole('heading', { name: 'Power Rankings', exact: true }) },
  { name: 'match-preview', path: `${LEAGUE}/matchup/${NEXT_MATCH}`, ready: banner },
  { name: 'match-result', path: `${LEAGUE}/matchup/${PLAYED_MATCH}`, ready: banner },
  { name: 'match-report', path: `${LEAGUE}/matchup/${NEXT_MATCH}/report`, ready: banner },
  { name: 'prep', path: `${LEAGUE}/prep`, ready: banner },
]

async function open(page: Page, baseURL: string | undefined, path: string, options = {}) {
  await blockRemote(page, baseURL)
  await mockLeague(page, options)
  await page.goto(path, { waitUntil: 'domcontentloaded' })
}

/** Every visible link and button in the bar is at least 44 px high and inside the screen. */
async function expectTapTargets(bar: Locator, width: number) {
  for (const target of await bar.locator('a, button').all()) {
    if (!await target.isVisible()) continue
    const box = (await target.boundingBox())!
    const label = `${await target.getAttribute('aria-label') ?? await target.innerText()} at ${width}`
    expect(Math.round(box.height), label).toBeGreaterThanOrEqual(44)
    expect(box.x, label).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width, label).toBeLessThanOrEqual(width + 0.5)
  }
}

for (const { name, path, ready } of SCREENS) {
  test(`redesign: ${name} at every width, light and dark`, async ({ page, baseURL }) => {
    test.setTimeout(90_000)
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(`${error.name}: ${error.message}`))
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, baseURL, path)
    await expect(ready(page)).toBeVisible(LOADED)

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width < 1024 ? 844 : 900 })
      for (const colorScheme of ['light', 'dark'] as const) {
        // What the theme switch does; the app reads the device setting only when a page loads.
        await page.evaluate((scheme) => { document.documentElement.className = scheme }, colorScheme)
        await page.waitForTimeout(250) // colour transitions
        await page.screenshot({ path: `${process.env.GATE_ARTIFACTS}/screenshots/phase1-${name}-${width}-${colorScheme}.png`, animations: 'disabled' })
      }
      await expect(ready(page)).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `sideways scroll at ${width}`).toBeLessThanOrEqual(0)

      const bottomBar = page.locator('[data-mobile-bottom-bar]')
      const sidebar = page.getByRole('navigation', { name: 'Main navigation' })
      if (width < 768) {
        await expect(bottomBar.getByRole('link')).toHaveText(['Home', 'Browse', 'New', 'Leagues', 'You'])
        await expectTapTargets(bottomBar, width)
      } else {
        await expect(bottomBar).toBeHidden()
      }
      if (width >= 1024) {
        const hrefs = await sidebar.getByRole('link').evaluateAll((links) => links.map((link) => link.getAttribute('href')))
        expect(hrefs.length).toBeGreaterThan(5)
        expect(new Set(hrefs).size, `one sidebar entry per destination: ${hrefs}`).toBe(hrefs.length)
        await expectTapTargets(sidebar, width)
      }

      // Match pages have a back link instead of the tabs.
      if (path.startsWith(LEAGUE) && !path.includes('/matchup/')) {
        const tabs = page.getByRole('navigation', { name: 'League', exact: true }).getByRole('link')
        await expect(tabs).toHaveCount(TABS.length)
        expect((await tabs.allInnerTexts()).map((text, i) => text.startsWith(TABS[i]))).toEqual(TABS.map(() => true))
        const boxes = await tabs.evaluateAll((links) => links.map((link) => {
          const { top, right } = link.getBoundingClientRect()
          return { top: Math.round(top), right, clipped: link.scrollWidth > link.clientWidth }
        }))
        expect(new Set(boxes.map((box) => box.top)).size, `tabs on one row at ${width}`).toBe(1)
        expect(boxes.every((box) => box.right <= width && !box.clipped), `no tab cut off at ${width}`).toBe(true)
        await expectTapTargets(page.locator('[data-league-nav]'), width)
        // Stats and Rankings: pills in the header, or on one line in the second row of Matches.
        const underMatches = /\/(schedule|prep|weekly-results|stats|rankings)$/.test(path)
        const stats = page.getByRole('navigation', { name: underMatches ? 'Matches' : 'League stats', exact: true })
        await expect(stats.getByRole('link')).toHaveText(underMatches ? ['Schedule', 'Prep', 'Results', 'Stats', 'Rankings'] : ['Stats', 'Power Rankings'])
        for (const link of await stats.getByRole('link').all()) await expect(link).toBeVisible()
        expect((await stats.boundingBox())!.height, `one line at ${width}`).toBeLessThan(60)
        await expectTapTargets(stats, width)
      }

      if (name === 'league-home') {
        const tops = (selector: string) => banner(page).locator(selector).evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))
        // Names share a first line; records share a line, also when one name is longer.
        for (const selector of ['[data-vs-name]', '[data-vs-detail]']) {
          const [left, right] = await tops(selector)
          expect(Math.abs(left - right), `${selector} level at ${width}`).toBeLessThanOrEqual(1)
        }
        await expect(banner(page).locator('[data-vs-strip-label]')).toHaveText(['Lagoon Lancers', 'Ember Knights'])
        expect(new Set(await tops('[data-vs-actions] > *')).size, `secondary actions on one row at ${width}`).toBe(1)
      }
    }
    expect(pageErrors).toEqual([])
  })
}

/** A stand-in for clerk-js, which is blocked here: enough for the header to know who is signed in. */
const stubClerk = (page: Page, username: string | null) => page.addInitScript((name) => {
  const user = name && { id: 'user_gate', username: name, imageUrl: '', hasImage: false, primaryEmailAddress: null, organizationMemberships: [] }
  const session = user && { id: 'sess_gate', status: 'active', user, getToken: async () => null, lastActiveToken: null, checkAuthorization: () => false }
  const client = { sessions: session ? [session] : [], signedInSessions: session ? [session] : [], signIn: {}, signUp: {} }
  const state = { client, session, user, organization: null }
  Object.assign(window, {
    __internal_ClerkUICtor: class {},
    Clerk: new Proxy({
      ...state, __internal_lastEmittedResources: state, telemetry: undefined, loaded: true, status: 'ready', isSignedIn: !!user, load: async () => {},
      addListener: (listener: (s: typeof state) => void) => { listener(state); return () => {} },
      on: (_event: string, handler: (status: string) => void, options?: { notify?: boolean }) => { if (options?.notify) handler('ready') },
      mountUserButton: (node: HTMLElement) => { node.innerHTML = '<button type="button" aria-label="Open user menu" style="width:32px;height:32px;border-radius:50%;background:#ddd"></button>' },
    } as Record<string, unknown>, { get: (target, key) => key in target || typeof key === 'symbol' || key === 'then' ? target[key as string] : () => {} }),
  })
}, username)

for (const [state, username] of [['clerk blocked', undefined], ['signed out', null], ['signed in', 'misty']] as const) {
  test(`redesign: the header account control, ${state}`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    if (username !== undefined) await stubClerk(page, username)
    await open(page, baseURL, '/lobby')
    const header = page.getByRole('banner')
    const control = state === 'signed in' ? header.locator('[data-header-initial]') : header.getByRole('link', { name: state === 'signed out' ? 'Sign In' : 'Account' })
    await expect(control).toBeVisible(LOADED)
    if (state === 'signed in') {
      await expect(control).toHaveText('M')
      await expect(header.getByRole('button', { name: 'Open user menu' })).toBeVisible()
    }
    for (const colorScheme of ['light', 'dark']) {
      await page.evaluate((scheme) => { document.documentElement.className = scheme }, colorScheme)
      await page.waitForTimeout(250)
      await header.screenshot({ path: `${process.env.GATE_ARTIFACTS}/screenshots/phase1-header-${state.replace(' ', '-')}-${colorScheme}.png` })
    }
  })
}

for (const phone of [false, true]) {
  test(`redesign: walkthrough video, ${phone ? 'phone' : 'desktop'}`, async ({ browser, baseURL }) => {
    test.setTimeout(120_000)
    const size = phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }
    const context = await browser.newContext({ baseURL, viewport: size, serviceWorkers: 'block', colorScheme: 'light', recordVideo: { dir: `${process.env.GATE_ARTIFACTS}/clips`, size } })
    const page = await context.newPage()
    const pause = () => page.waitForTimeout(1200)
    const scroll = async () => {
      await page.mouse.wheel(0, 500)
      await pause()
      await page.evaluate(() => window.scrollTo({ top: 0 }))
      await pause()
    }

    await open(page, baseURL, '/', { commissioner: true })
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await scroll()

    await page.goto(LEAGUE, { waitUntil: 'domcontentloaded' })
    await expect(banner(page)).toBeVisible(LOADED)
    await scroll()
    // The banner's own border colour, not the page's: the dark one is invisible on navy.
    await expect(banner(page).getByRole('link', { name: 'Match preview' })).toHaveCSS('border-top-color', 'rgb(113, 128, 173)')
    await page.getByRole('button', { name: 'Commissioner menu' }).click()
    await expect(page.getByRole('menuitem')).toHaveCount(6)
    await pause()
    await page.keyboard.press('Escape')

    await banner(page).getByRole('link', { name: 'Match preview' }).click()
    await expect(page.getByRole('heading', { level: 1, name: /Lagoon Lancers vs Ember Knights/ })).toBeAttached(LOADED)
    await expect(banner(page)).toBeVisible()
    await scroll()

    await page.getByRole('link', { name: 'Gate League' }).click()
    await banner(page).getByRole('link', { name: 'Prep this match' }).click(LOADED)
    await expect(page.locator('[data-prep-toolbar]')).toBeVisible(LOADED)
    await expect(banner(page)).toBeVisible()
    await scroll()

    const matches = page.getByRole('navigation', { name: 'Matches', exact: true })
    for (const name of ['Stats', 'Rankings']) {
      await matches.getByRole('link', { name }).click()
      await expect(page).toHaveURL(name === 'Stats' ? /\/stats$/ : /\/rankings$/)
      await expect(matches.getByRole('link', { name })).toHaveAttribute('aria-current', 'page', LOADED)
      await pause()
    }

    await page.getByRole('navigation', { name: 'League', exact: true }).getByRole('link', { name: 'Teams' }).click()
    await expect(page.locator('[data-slant-panel]').first()).toBeVisible(LOADED)
    if (phone) await expect(page.locator('[data-mobile-bottom-bar]').getByRole('link')).toHaveCount(5)
    await scroll()

    await context.close()
    await page.video()!.saveAs(`${process.env.GATE_ARTIFACTS}/clips/phase1-${phone ? 'phone' : 'desktop'}.webm`)
    await page.video()!.delete()
  })
}

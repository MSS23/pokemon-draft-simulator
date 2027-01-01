import { test, expect, type Page } from '@playwright/test'
import { blockRemote, stubClerk } from './gate-page'
import { LEAGUE_ID, MY_TEAM, NEXT_MATCH, ROSTER_SIZES, mockLeague } from './league-fixture'

const WIDTHS = [390, 768, 1024, 1280, 1440, 1920]
const LEAGUE = `/league/${LEAGUE_ID}`
const LOADED = { timeout: 15_000 }

const banner = (page: Page) => page.locator('[data-vs-banner]').first()
const rosters = (page: Page) => page.locator('[data-slant-roster]')
const cards = (page: Page) => page.locator('[data-team-card]')
const SCREENS = [
  { name: 'league-home', path: LEAGUE, sizes: [] },
  { name: 'teams', path: `${LEAGUE}/teams`, sizes: ROSTER_SIZES },
  { name: 'my-team', path: `${LEAGUE}/team/${MY_TEAM}`, sizes: ROSTER_SIZES.slice(0, 1) },
  { name: 'match-preview', path: `${LEAGUE}/matchup/${NEXT_MATCH}`, sizes: ROSTER_SIZES.slice(0, 2) },
]

/** The viewer is signed in and coaches Lagoon Lancers, or with `signedIn: false` is a visitor from the outside. */
async function open(page: Page, baseURL: string | undefined, path: string, options: Parameters<typeof mockLeague>[1] = {}) {
  await stubClerk(page, options.signedIn === false ? null : 'misty')
  await blockRemote(page, baseURL)
  await mockLeague(page, { signedIn: true, ...options })
  await page.goto(path, { waitUntil: 'domcontentloaded' })
}
const setTheme = async (page: Page, scheme: 'light' | 'dark') => {
  await page.evaluate((name) => { document.documentElement.className = name }, scheme)
  await page.waitForTimeout(250) // colour transitions
}

/** Every sprite in a panel has loaded and can be seen: decoded, and no element around it is transparent. */
async function expectSprites(page: Page, atLeast: number) {
  // Sprites are lazy: bring each one near the screen, then wait for all.
  await page.evaluate(async () => {
    for (const img of document.querySelectorAll('[data-slant-panel] img')) {
      img.scrollIntoView({ block: 'center' })
      await new Promise((done) => setTimeout(done, 30))
    }
    window.scrollTo(0, 0)
  })
  await expect.poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>('[data-slant-panel] img')]
    .filter((img) => {
      for (let el: Element | null = img; el; el = el.parentElement) if (Number(getComputedStyle(el).opacity) < 0.99) return true
      return !img.complete || img.naturalWidth === 0
    }).map((img) => `${img.alt} ${img.currentSrc}`)), { message: 'sprites that did not load or stay invisible', timeout: 20_000 }).toEqual([])
  expect(await page.locator('[data-slant-panel] img').count()).toBeGreaterThanOrEqual(atLeast)
}

for (const { name, path, sizes } of SCREENS) {
  // 10 to 12 Pokemon a roster; the banner on League Home shows 6 a side.
  const mons = sizes.reduce((sum, size) => sum + size, 0)
  test(`phase 2a: ${name} at every width, light and dark`, async ({ page, baseURL }) => {
    test.setTimeout(120_000)
    const pageErrors: string[] = []
    page.on('pageerror', (error) => pageErrors.push(`${error.name}: ${error.message}`))
    await page.setViewportSize({ width: 390, height: 844 })
    await open(page, baseURL, path)
    await expect(name === 'league-home' ? banner(page) : rosters(page).first()).toBeVisible(LOADED)
    await expect(rosters(page)).toHaveCount(sizes.length)
    await expectSprites(page, mons || 12)

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width < 1024 ? 844 : 900 })
      for (const scheme of ['light', 'dark'] as const) {
        await setTheme(page, scheme)
        await page.screenshot({ path: `${process.env.GATE_ARTIFACTS}/screenshots/phase2a-${name}-${width}-${scheme}.png`, animations: 'disabled', fullPage: true })
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `sideways scroll at ${width}`).toBeLessThanOrEqual(0)
      await expectSprites(page, 1)

      // Tall panels with the name in full, on every roster.
      const panels = await page.locator('[data-slant-roster] [data-slant-panel]').evaluateAll((els) => els.map((el) => {
        const { width, height } = el.getBoundingClientRect()
        const text = el.querySelector<HTMLElement>('[data-slant-name]')!
        return { name: el.getAttribute('data-slant-panel'), tall: height > width, art: el.querySelector('img')!.getBoundingClientRect().height, cut: text.scrollWidth > text.clientWidth + 1 }
      }))
      expect(panels, `panels at ${width}`).toHaveLength(mons)
      for (const panel of panels) expect(panel, `${panel.name} at ${width}`).toMatchObject({ tall: true, cut: false })
      for (const panel of panels) expect(panel.art, `${panel.name} at ${width}`).toBeGreaterThan(90)

      // The slanted edges never cut the art: its box lies inside the leaning sides of its tile.
      const cut = await page.locator('.slant-strip > li, .slant-roster li').evaluateAll((tiles) => tiles.flatMap((li) => {
        const img = li.querySelector('img')
        if (!img) return []
        const tile = li.getBoundingClientRect(), art = img.getBoundingClientRect(), style = getComputedStyle(li)
        const strip = !!li.closest('.slant-strip'), number = (name: string) => parseFloat(style.getPropertyValue(name))
        const lean = strip ? tile.width * 0.1 : number('--lean')
        const left = strip ? Number(!!li.previousElementSibling) : number('--l'), right = strip ? Number(!!li.nextElementSibling) : number('--r')
        const over = Math.max(
          tile.left + left * lean * (1 - (art.top - tile.top) / tile.height) - art.left,
          art.right - (tile.right - right * lean * ((art.bottom - tile.top) / tile.height)))
        return over > 1 ? [`${img.alt}: ${over.toFixed(1)} px`] : []
      }))
      expect(cut, `art cut by a slanted edge at ${width}`).toEqual([])

      if (name === 'league-home' && width >= 768) {
        // The two sprite rows never read as one strip.
        const [left, right] = await banner(page).locator('.slant-strip').evaluateAll((els) => els.map((el) => { const { left, right } = el.getBoundingClientRect(); return { left, right } }))
        expect(right.left - left.right, `gap between the two rosters at ${width}`).toBeGreaterThanOrEqual(36)
      }
    }
    // A second visit takes the sprites from the cache, where an image can load before React listens.
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(name === 'league-home' ? banner(page) : rosters(page).first()).toBeVisible(LOADED)
    await expectSprites(page, mons || 12)
    expect(pageErrors).toEqual([])
  })
}

test('phase 2a: no panel is empty while the image hosts are slow', async ({ page, baseURL }) => {
  await stubClerk(page, 'misty')
  await blockRemote(page, baseURL)
  await mockLeague(page, { signedIn: true })
  let release = () => {}
  const held = new Promise<void>((done) => { release = done })
  await page.route((url) => url.origin !== baseURL, async (route) => {
    if (route.request().resourceType() === 'image') await held
    await route.fallback()
  })
  await page.goto(`${LEAGUE}/teams`, { waitUntil: 'domcontentloaded' })
  const panels = page.locator('[data-slant-panel]')
  const fallbacks = page.locator('[data-slant-panel] [data-sprite-fallback]')
  await expect(rosters(page)).toHaveCount(ROSTER_SIZES.length, LOADED)
  await expect(fallbacks).toHaveCount(await panels.count())
  await expect(fallbacks.first()).toBeVisible()
  await page.screenshot({ path: `${process.env.GATE_ARTIFACTS}/screenshots/phase2a-slow-images.png`, animations: 'disabled' })
  release()
  await expectSprites(page, ROSTER_SIZES.reduce((sum, size) => sum + size, 0))
  await expect(fallbacks).toHaveCount(0)
})

test('phase 2a: sort the teams and find a Pokemon', async ({ page, baseURL }) => {
  await open(page, baseURL, `${LEAGUE}/teams`)
  const order = () => cards(page).evaluateAll((els) => els.map((el) => el.querySelector('h3')!.textContent!.replace(' (you)', '')))
  await expect(cards(page)).toHaveCount(4, LOADED)
  await page.getByLabel('Sort by').selectOption({ label: 'Draft order' })
  expect(await order()).toEqual(['Lagoon Lancers', 'Ember Knights', 'Moss Giants', 'Volt Riders'])
  await page.getByLabel('Sort by').selectOption({ label: 'Points spent' })
  expect(await order()).toEqual(['Moss Giants', 'Ember Knights', 'Volt Riders', 'Lagoon Lancers'])
  await page.getByLabel('Find a Pokémon').fill('tyran')
  await expect(cards(page)).toHaveCount(2)
  await expect(page.getByText('Has Tyranitar')).toHaveCount(2)
  await expect(page.locator('main').getByRole('status').filter({ hasText: '2 of 4 teams' })).toBeVisible()
  await page.screenshot({ path: `${process.env.GATE_ARTIFACTS}/screenshots/phase2a-teams-find.png`, animations: 'disabled' })
})

test('phase 2a: the main button follows the match, and only visitors get the analysis here', async ({ page, baseURL }) => {
  await open(page, baseURL, `${LEAGUE}/matchup/${NEXT_MATCH}`)
  const quiet = banner(page).locator('[data-vs-actions]')
  await expect(quiet.getByRole('link', { name: 'Record result' })).toBeVisible(LOADED)
  await expect(banner(page).getByRole('link', { name: 'Prep this match' })).toBeVisible()
  await expect(quiet.getByRole('link', { name: 'Prep this match' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Matchup analysis' })).toHaveCount(0)
  await page.locator('#scouting-highlights').scrollIntoViewIfNeeded() // it loads when it is near the screen
  await expect(page.locator('[data-scouting="Ember Knights"]')).toContainText('Brought most')
  await expect(page.locator('[data-last-meeting]')).toContainText('Week 1')

  // The league has moved on to week 5: week 4 is due.
  const later = await page.context().newPage()
  await open(later, baseURL, `${LEAGUE}/matchup/${NEXT_MATCH}`, { currentWeek: 5 })
  const laterQuiet = banner(later).locator('[data-vs-actions]')
  await expect(laterQuiet.getByRole('link', { name: 'Prep this match' })).toBeVisible(LOADED)
  await expect(laterQuiet.getByRole('link', { name: 'Record result' })).toHaveCount(0)
  await later.setViewportSize({ width: 1280, height: 900 })
  await later.screenshot({ path: `${process.env.GATE_ARTIFACTS}/screenshots/phase2a-match-due-1280.png`, animations: 'disabled' })

  const visitor = await page.context().newPage()
  await open(visitor, baseURL, `${LEAGUE}/matchup/${NEXT_MATCH}`, { signedIn: false })
  await expect(visitor.getByRole('heading', { name: 'Matchup analysis' })).toBeVisible(LOADED)
  await expect(banner(visitor).getByRole('link', { name: 'Prep this match' })).toHaveCount(0)
  await visitor.setViewportSize({ width: 1280, height: 900 })
  await visitor.screenshot({ path: `${process.env.GATE_ARTIFACTS}/screenshots/phase2a-match-visitor-1280.png`, animations: 'disabled', fullPage: true })
})

test('phase 2a: League Home has the table beside the matches, and the phone menu adds to the bottom bar', async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await open(page, baseURL, LEAGUE)
  const table = page.locator('[data-compact-standings]')
  await expect(table.getByRole('listitem')).toHaveCount(4, LOADED)
  await expect(page.getByText('An open fixture carries over without a loss.')).toHaveCount(1)

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(table).toBeHidden()
  const bar = await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('link').evaluateAll((els) => els.map((el) => el.getAttribute('href')))
  expect(bar).toHaveLength(5)
  await page.getByRole('button', { name: 'Open menu' }).click()
  const menu = page.getByRole('dialog', { name: 'Menu' })
  await expect(menu.getByRole('link', { name: 'Join with code' })).toBeVisible()
  await page.screenshot({ path: `${process.env.GATE_ARTIFACTS}/screenshots/phase2a-phone-menu-390.png`, animations: 'disabled' })
  const listed = () => menu.getByRole('link').evaluateAll((els) => els.filter((el) => el.getClientRects().length).map((el) => el.getAttribute('href')))
  const phone = await listed()
  expect(phone.filter((href) => bar.includes(href))).toEqual([])

  // Every destination of the full menu is on the bar or in the phone menu.
  await page.setViewportSize({ width: 768, height: 900 })
  expect((await listed()).filter((href) => !phone.includes(href) && !bar.includes(href))).toEqual([])
})

for (const phone of [false, true]) {
  test(`phase 2a: walkthrough video, ${phone ? 'phone' : 'desktop'}`, async ({ browser, baseURL }) => {
    test.setTimeout(120_000)
    const size = phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }
    const context = await browser.newContext({ baseURL, viewport: size, serviceWorkers: 'block', colorScheme: 'light', recordVideo: { dir: `${process.env.GATE_ARTIFACTS}/clips`, size } })
    const page = await context.newPage()
    const pause = () => page.waitForTimeout(1000)
    const scroll = async () => {
      for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, 500); await pause() }
      await page.evaluate(() => window.scrollTo({ top: 0 }))
      await pause()
    }
    const tab = (name: string) => page.getByRole('navigation', { name: 'League', exact: true }).getByRole('link', { name })

    await open(page, baseURL, LEAGUE)
    await expect(banner(page)).toBeVisible(LOADED)
    await scroll()

    await tab('Teams').click()
    await expect(rosters(page)).toHaveCount(4, LOADED)
    await scroll()
    await page.getByLabel('Sort by').selectOption({ label: 'Points spent' })
    await pause()
    await page.getByLabel('Find a Pokémon').pressSequentially('garchomp', { delay: 60 })
    await expect(cards(page)).toHaveCount(1)
    await pause()

    await page.getByRole('link', { name: 'Open my team' }).click()
    await expect(page.getByRole('link', { name: 'Build my team' })).toBeVisible(LOADED)
    await scroll()
    await page.getByRole('button', { name: 'Import / copy Pokepaste' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await pause()
    await page.keyboard.press('Escape')

    await tab('Home').click()
    await banner(page).getByRole('link', { name: 'Match preview' }).click(LOADED)
    await expect(rosters(page)).toHaveCount(2, LOADED)
    await setTheme(page, 'dark')
    await scroll()

    await context.close()
    await page.video()!.saveAs(`${process.env.GATE_ARTIFACTS}/clips/phase2a-${phone ? 'phone' : 'desktop'}.webm`)
    await page.video()!.delete()
  })
}

import { test, expect } from '@playwright/test'
import { blockRemote } from './gate-page'

// Screens that render signed out and without a database.
const SCREENS = [
  { name: 'home', path: '/', heading: /draft your team\.\s*run the league/i },
  { name: 'formats', path: '/formats', heading: /draft league formats/i },
  { name: 'format-reg-md', path: '/formats/vgc-reg-md', heading: /draft league$/i },
  { name: 'guide', path: '/guides/how-to-run-a-pokemon-draft-league', heading: /draft league/i },
  { name: 'mock-draft', path: '/mock-draft', heading: /mock draft/i },
  { name: 'mock-draft-quick', path: '/mock-draft?quick=1', heading: /mock draft/i },
  { name: 'start-league', path: '/start-league', heading: /start a league/i },
  ...['', '/schedule', '/teams', '/prep', '/bracket', '/recap'].map((section) => (
    { name: `demo${section.replace('/', '-')}`, path: `/demo/pallet-town${section}`, heading: /pallet town league/i }
  )),
]

const VIEWPORTS = [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
]

for (const { name, path, heading } of SCREENS) {
  for (const viewport of VIEWPORTS) {
    test(`${name} at ${viewport.width}`, async ({ page, baseURL }) => {
      await page.setViewportSize(viewport)

      await blockRemote(page, baseURL)

      const pageErrors: string[] = []
      page.on('pageerror', (error) => pageErrors.push(`${error.name}: ${error.message}`))

      const response = await page.goto(path, { waitUntil: 'domcontentloaded' })
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()

      // Let the page hydrate, then scroll through it so sections that fade in on scroll show up.
      await page.waitForTimeout(1000)
      await page.evaluate(async () => {
        for (let y = 0; y < document.body.scrollHeight; y += window.innerHeight / 2) {
          window.scrollTo(0, y)
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
        window.scrollTo(0, 0)
      })
      await page.waitForTimeout(1000)
      await page.screenshot({
        path: `${process.env.GATE_ARTIFACTS}/screenshots/${name}-${viewport.width}.png`,
        fullPage: true,
      })

      await expect(page.getByText(/something went wrong|application error/i)).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
      expect(pageErrors).toEqual([])
    })
  }
}

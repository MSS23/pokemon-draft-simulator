import { expect, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'

// Shared by the draft e2e specs. Screenshots go to test-results/e2e-two-player/ (git-ignored).
export const SHOT_DIR = path.resolve('test-results/e2e-two-player')

export async function shot(page: Page, name: string) {
  fs.mkdirSync(SHOT_DIR, { recursive: true })
  // Failure shots capture the whole page: the Pokemon grid sits below the fold.
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), fullPage: name.startsWith('err-') }).catch(() => {})
}

/** Soft-deletes the draft with this room code from the host's dashboard. */
export async function deleteDraftFromDashboard(host: Page, code: string) {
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

export async function dismissOverlays(page: Page) {
  for (const name of [/continue to draft/i, /got it/i]) {
    const b = page.getByRole('button', { name }).first()
    if (await b.isVisible().catch(() => false)) await b.click({ timeout: 2_000 }).catch(() => {})
  }
}

export async function whoseTurn(...pages: Page[]): Promise<Page | null> {
  for (const p of pages) {
    const onClock = p.getByText(/You are on the clock|You — On the Clock/i).first()
    if (await onClock.isVisible().catch(() => false)) return p
  }
  return null
}

export const pickLagMs: number[] = []

const sortedPages = new WeakSet<Page>()

/** The grid virtualizes above 100 cards, so only mounted cards are visible: hide drafted and sort cheapest first, once per page. */
async function cheapestFirst(page: Page) {
  if (sortedPages.has(page)) return
  const hide = page.getByRole('button', { name: 'Hide drafted' })
  if ((await hide.getAttribute('aria-pressed').catch(() => null)) === 'false') await hide.click()
  await page.getByRole('combobox').filter({ hasText: /Dex Order|Sort by/ }).first().click()
  await page.getByRole('option', { name: 'Cost (Low-High)' }).click()
  sortedPages.add(page)
}

export async function makePick(page: Page, label: string, host: Page, other: Page) {
  await dismissOverlays(page)
  await page.locator('[role="article"][aria-label]').first().waitFor({ state: 'visible', timeout: 20_000 })
  await cheapestFirst(page)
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
  if (parsed.length === 0) {
    // Why: the cheapest undrafted cards and the labels that ruled them out.
    const all = await page.locator('[role="article"][aria-label]:not([aria-label*="drafted"])').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))
    const cheapest = all.sort((a, b) => Number((a.match(/(\d+) points/) ?? [])[1]) - Number((b.match(/(\d+) points/) ?? [])[1])).slice(0, 4)
    console.log(`[diag] ${label}: ${all.length} undrafted cards, cheapest: ${cheapest.join(' | ')}`)
    return skipTurn('has no affordable card')
  }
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
  // The pick feed, not the grid: grid cards can be hidden (Hide drafted) or unmounted (virtualized).
  const seen = await other.getByRole('region', { name: 'Pick feed' }).getByText(name, { exact: true }).first()
    .waitFor({ state: 'attached', timeout: 20_000 }).then(() => true, () => false)
  if (seen) pickLagMs.push(Date.now() - clicked)
  await confirm.waitFor({ state: 'hidden', timeout: 20_000 })
  console.log(`[pick] ${label} drafted ${name} (${parsed[0].cost})`)
  return name
}


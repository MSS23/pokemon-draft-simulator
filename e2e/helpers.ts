import { expect, type Browser, type Page } from '@playwright/test'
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
  // The draft-order reveal covers the room while it animates; its own Skip button (not the host's turn Skip).
  const revealSkip = page.locator('div.fixed.inset-0').getByRole('button', { name: /^skip$/i }).first()
  if (await revealSkip.isVisible().catch(() => false)) await revealSkip.click({ timeout: 2_000 }).catch(() => {})
  for (const name of [/continue to draft/i, /got it/i]) {
    const b = page.getByRole('button', { name }).first()
    if (await b.isVisible().catch(() => false)) await b.click({ timeout: 2_000 }).catch(() => {})
  }
}

export async function whoseTurn(...pages: Page[]): Promise<Page | null> {
  for (const p of pages) {
    const onClock = p.getByText(/P\d+ · You$|You are on the clock|You — On the Clock/i).first()
    if (await onClock.isVisible().catch(() => false)) return p
  }
  return null
}

export const pickLagMs: number[] = []

const sortedPages = new WeakSet<Page>()

/** The grid virtualizes above 100 cards, so only mounted cards are visible: hide drafted and sort cheapest first, once per page. */
export async function cheapestFirst(page: Page) {
  if (sortedPages.has(page)) return
  const hide = page.getByRole('button', { name: 'Hide drafted' })
  // Phones keep it inside the filter panel.
  const filters = page.getByRole('button', { name: /^Pool filters/ })
  const inPanel = !(await hide.isVisible())
  if (inPanel) await filters.click()
  if ((await hide.getAttribute('aria-pressed').catch(() => null)) === 'false') await hide.click()
  if (inPanel) await filters.click()
  await page.getByRole('combobox').filter({ hasText: /Dex Order|Sort by/ }).first().click()
  await page.getByRole('option', { name: 'Cost (Low-High)' }).click()
  sortedPages.add(page)
}

/** Call after page.reload(): the pool's sort and "Hide drafted" are back to their defaults. */
export const pageReloaded = (page: Page) => { sortedPages.delete(page) }

export async function makePick(page: Page, label: string, host: Page, other: Page) {
  await dismissOverlays(page)
  await page.locator('[role="article"][aria-label]').first().waitFor({ state: 'visible', timeout: 20_000 })
  // The draft-order reveal can open just after the check above and swallow these clicks: dismiss it and try again.
  for (let attempt = 1; ; attempt++) {
    try { await cheapestFirst(page); break } catch (e) {
      if (attempt === 3) throw e
      await page.keyboard.press('Escape').catch(() => {})
      await dismissOverlays(page)
    }
  }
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
  const activity = other.getByRole('tab', { name: /^Activity/ })
  const mobile = await activity.isVisible()
  // The final pick can replace the room tabs with the recap during the click.
  if (mobile) await activity.click({ timeout: 3000 }).catch(async error => {
    if (!await other.getByText(/Draft Complete|Draft Recap/i).first().isVisible()) throw error
  })
  const seen = await other.getByRole('region', { name: 'Pick feed' }).getByText(name, { exact: true }).first()
    .waitFor({ state: 'attached', timeout: 20_000 }).then(() => true, () => false)
  if (mobile && seen && await activity.isVisible()) {
    // Next's development indicator covers the lower left of the tab.
    await other.getByRole('tab', { name: 'Pool', exact: true }).click({ position: { x: 62, y: 12 } })
  }
  if (seen) pickLagMs.push(Date.now() - clicked)
  await confirm.waitFor({ state: 'hidden', timeout: 20_000 })
  console.log(`[pick] ${label} drafted ${name} (${parsed[0].cost})`)
  return name
}


/**
 * Signs in Clerk DEVELOPMENT users e2e_p1..e2e_pN, one browser context each, one at a time
 * (parallel ticket sign-ins on the dev instance time out now and then). Every console error,
 * page error and HTTP status >= 400 is recorded per player in `errors`, unless that player's
 * index is in `muted`. `secret` must be an sk_test_ key.
 */
export async function signInPlayers(browser: Browser, count: number, secret: string) {
  expect(secret.startsWith('sk_test_'), 'Clerk development key (sk_test_)').toBe(true)
  const clerk = async (pathname: string, init?: RequestInit) => {
    const res = await fetch(`https://api.clerk.com/v1${pathname}`, { ...init, headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' } })
    const body = await res.json()
    expect(res.ok, `Clerk ${pathname}: ${JSON.stringify(body).slice(0, 300)}`).toBe(true)
    return body
  }
  const pages: Page[] = []
  const errors: string[] = []
  const muted = new Set<number>()
  for (let i = 0; i < count; i++) {
    const ctx = await browser.newContext()
    await ctx.addInitScript(() => { localStorage.setItem('tour:completed', '1'); localStorage.setItem('draft-tour-completed', '1') })
    const page = await ctx.newPage()
    page.on('pageerror', (e) => { if (!muted.has(i)) errors.push(`p${i + 1} pageerror: ${String(e.message).slice(0, 300)}`) })
    page.on('console', (m) => { if (m.type() === 'error' && !muted.has(i)) errors.push(`p${i + 1} console: ${m.text().slice(0, 300)}`) })
    page.on('response', (r) => { if (r.status() >= 400 && !muted.has(i)) errors.push(`p${i + 1} http ${r.status()}: ${r.url().split('?')[0].slice(0, 160)}`) })
    const users = await clerk(`/users?username=e2e_p${i + 1}`)
    expect(users.length, `Clerk dev user e2e_p${i + 1} exists`).toBe(1)
    let ok = false
    for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
      const t = await clerk('/sign_in_tokens', { method: 'POST', body: JSON.stringify({ user_id: users[0].id, expires_in_seconds: 600 }) })
      await page.goto(`/sign-in?__clerk_ticket=${encodeURIComponent(t.token)}`)
      ok = await page.waitForFunction(() => !!(window as unknown as { Clerk?: { user?: unknown } }).Clerk?.user, null, { timeout: 30_000 }).then(() => true, () => false)
    }
    expect(ok, `e2e_p${i + 1} signed in`).toBe(true)
    // A server-protected page proves the session cookie reached the server, not just clerk-js.
    await page.goto('/dashboard')
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 30_000 })
    pages.push(page)
  }
  console.log(`[auth] ${count} accounts signed in`)
  return { pages, errors, muted }
}

export function printErrors(errors: string[]) {
  console.log(`[errors] ${errors.length ? [...new Set(errors)].slice(0, 20).join('\n[errors] ') : 'none'}`)
}

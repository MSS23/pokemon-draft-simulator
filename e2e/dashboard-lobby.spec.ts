import { test, expect } from '@playwright/test'
import { signInPlayers } from './helpers'

const secret = process.env.E2E_CLERK_SECRET_KEY ?? ''
test.skip(!secret.startsWith('sk_test_'), 'Requires a Clerk development instance and local Supabase')

test('a returning player can open the dashboard and find public rooms on desktop and mobile', async ({ browser, baseURL }, info) => {
  test.setTimeout(180_000)
  expect(baseURL).toMatch(/^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/)
  const { pages: [page], errors } = await signInPlayers(browser, 1, secret)
  try {
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/dashboard')
      await expect(page.getByRole('heading', { name: 'My Drafts' })).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText('Live drafts', { exact: true })).toBeVisible()
      await expect(page.getByRole('link', { name: /Practice (draft|from slot)/ }).first()).toBeVisible()
      const views = page.getByRole('tablist').filter({ has: page.getByRole('tab', { name: /^Leagues/ }) })
      await expect(views).toBeVisible()
      expect(await views.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      await expect(page.getByText('Active competitions', { exact: true })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.screenshot({ path: info.outputPath(`dashboard-${width}.png`), animations: 'disabled' })

      if (width < 768) {
        const nav = page.getByRole('navigation', { name: 'Mobile navigation' })
        await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
        await expect(nav.getByRole('link', { name: 'New' })).toHaveAttribute('href', '/start-league')
        await expect(nav.getByRole('link', { name: 'Leagues' })).toHaveAttribute('href', '/dashboard?view=leagues')
        await page.getByRole('button', { name: 'Open menu' }).click()
        const menu = page.getByRole('dialog', { name: 'Menu' })
        // Phones have it on the bottom bar.
        await expect(menu.getByRole('link', { name: 'Profile & settings' })).toBeHidden()
        await page.keyboard.press('Escape')
        await expect(menu).toBeHidden()
        await nav.getByRole('link', { name: 'You' }).click()
        await page.goto('/settings')
        for (const name of ['Account', 'Alerts', 'Privacy', 'Profile']) {
          const tab = page.getByRole('tab', { name, exact: true })
          await tab.click()
          await expect(tab).toHaveAttribute('aria-selected', 'true')
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
        }
        await nav.getByRole('link', { name: 'Browse' }).click()
      } else await page.goto('/lobby')
      await expect(page.getByText(/open to join/)).toBeVisible({ timeout: 30_000 })
      await expect(page.getByText('Loading leagues…')).toHaveCount(0, { timeout: 20_000 })
      await expect(page.getByText(/Couldn’t refresh/)).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.screenshot({ path: info.outputPath(`lobby-${width}.png`), animations: 'disabled' })
      await page.getByRole('button', { name: 'Open', exact: true }).click()
      await page.getByRole('searchbox').fill('zzzz-no-matching-room-zzzz')
      await expect(page.getByText('No drafts match your search.')).toBeVisible()
      await page.getByRole('button', { name: 'Clear filters' }).click()
      await expect(page.getByRole('searchbox')).toHaveValue('')
    }
    expect(errors.filter(e => /pageerror|http 4[0-9]{2}: http:\/\/(localhost|127)|http 5[0-9]{2}/.test(e))).toEqual([])
  } finally {
    await page.context().close()
  }
})

test('signed-out phone routes reach the correct authentication form', async ({ page, baseURL }) => {
  expect(baseURL).toMatch(/^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/)
  await page.setViewportSize({ width: 360, height: 780 })
  for (const [route, destination] of [['/auth/login', '/sign-in'], ['/auth/register', '/sign-up'], ['/auth/reset-password', '/sign-in']]) {
    await page.goto(route)
    await expect(page).toHaveURL(url => url.pathname === destination)
    // Registration may be social-only, in which case Clerk has no form element.
    await expect(page.getByRole('heading', { name: destination === '/sign-up' ? /create.*account/i : /sign in/i })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('button', { name: /Continue with/ }).first()).toBeEnabled()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  }
})

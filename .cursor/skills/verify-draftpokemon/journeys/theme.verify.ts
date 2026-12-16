import { test, expect, type Page } from './journey'

const choose = async (page: Page, theme: string) => {
  await page.getByRole('button', { name: 'Toggle theme' }).click()
  await page.getByRole('menuitem', { name: theme }).click()
}

test('theme: dark sticks across reload and pages, system follows the device', async ({ page, proof }) => {
  const html = page.locator('html')
  await page.goto('/formats')
  await expect(html).not.toHaveClass(/\bdark\b/)
  await proof('light')

  await choose(page, 'Dark')
  await expect(html).toHaveClass(/\bdark\b/)
  await proof('dark')
  await page.reload()
  await expect(html).toHaveClass(/\bdark\b/)
  await page.goto('/mock-draft')
  await expect(html).toHaveClass(/\bdark\b/)
  await proof('dark-other-page')

  await choose(page, 'System')
  await expect(html).not.toHaveClass(/\bdark\b/)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.reload()
  await expect(html).toHaveClass(/\bdark\b/)

  await choose(page, 'Light')
  await expect(html).not.toHaveClass(/\bdark\b/)
  await proof('light-on-dark-device')
})

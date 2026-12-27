import { test, expect } from './journey'

test('formats: index, one format, its pool and prices', async ({ page, proof, request }) => {
  await page.goto('/formats')
  await expect(page.getByRole('heading', { level: 1, name: 'Pokémon draft league formats' })).toBeVisible()
  for (const group of ['Pokémon Champions', 'VGC (Scarlet & Violet)', 'Smogon singles']) {
    await expect(page.getByRole('heading', { level: 2, name: group })).toBeVisible()
  }
  await proof('index')

  const main = page.locator('#main, body').first()
  const links = await main.locator('a[href^="/formats/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')!))
  expect(links.length).toBeGreaterThan(5)
  for (const href of links) expect((await request.get(href)).status(), href).toBe(200)

  await main.locator('a[href="/formats/vgc-reg-md"]').click()
  await expect(page).toHaveURL(/\/formats\/vgc-reg-md$/)
  await expect(page.getByRole('heading', { level: 1, name: /draft league$/ })).toBeVisible()

  // The stated pool size, the per-price counts and the listed Pokemon must agree.
  const stated = Number(await page.getByRole('definition').nth(2).innerText())
  const pool = page.getByRole('region', { name: 'Legal Pokémon and point values' })
  const counts = (await pool.getByRole('heading', { level: 3 }).allInnerTexts()).map((t) => Number(t.match(/\((\d+)\)/)![1]))
  expect(stated).toBeGreaterThan(0)
  expect(counts.reduce((a, b) => a + b, 0)).toBe(stated)
  await expect(pool.getByRole('listitem')).toHaveCount(stated)
  await expect(page.getByRole('link', { name: /^Start a .* draft$/ }).first()).toHaveAttribute('href', '/create-draft?format=vgc-reg-md')
  await proof('format-top')
  await pool.getByRole('heading', { level: 3 }).first().scrollIntoViewIfNeeded()
  await proof('format-pool')
  expect(await page.locator('main main').count(), 'nested main').toBe(0)
  const search = pool.getByRole('searchbox', { name: 'Search legal Pokémon' })
  await expect(search).toHaveAttribute('name', 'q')
  await search.fill('garch')
  await expect(pool.getByRole('listitem')).toHaveText(['Garchomp'])
  await expect(pool.getByText('1 match')).toBeVisible()
  await proof('format-search')
  await search.fill('regigigas')
  await expect(pool.getByRole('heading', { level: 3 })).toHaveText(/^10 points/)
  await search.fill('')
  await expect(pool.getByRole('listitem')).toHaveCount(stated)

  await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Formats' }).click()
  await expect(page).toHaveURL(/\/formats$/)

  expect((await page.goto('/formats/no-such-format'))?.status()).toBe(404)
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await proof('unknown-format')
})

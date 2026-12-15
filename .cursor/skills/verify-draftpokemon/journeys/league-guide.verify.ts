import { test, expect } from './journey'

test('guide: reached from formats, seven steps, links on', async ({ page, proof }) => {
  await page.goto('/formats')
  await page.getByRole('link', { name: 'how to run a Pokémon draft league' }).click()
  await expect(page).toHaveURL(/\/guides\/how-to-run-a-pokemon-draft-league$/)
  await expect(page.getByRole('heading', { level: 1, name: 'How to run a Pokémon draft league' })).toBeVisible()
  await proof('guide')

  const steps = page.getByRole('article').getByRole('heading', { level: 2, name: /^\d\. / })
  await expect(steps).toHaveCount(7)
  await steps.last().scrollIntoViewIfNeeded()
  await proof('last-step')

  await expect(page.getByRole('link', { name: 'Create a draft' })).toHaveAttribute('href', '/create-draft')
  await page.getByRole('link', { name: 'Browse formats' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Pokémon draft league formats' })).toBeVisible()
  await proof('back-on-formats')
})

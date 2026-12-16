import { test, expect } from './journey'

test('mock draft: set up, pick, resume, finish, recap', async ({ page, proof }) => {
  await page.goto('/mock-draft')
  const budget = page.getByTestId('mock-budget')
  const feed = page.getByRole('list', { name: 'Pick feed' })
  const yourPick = page.getByRole('status').filter({ hasText: 'Your pick' })
  const legal = page.locator('button[aria-label^="Draft "]:enabled')

  await test.step('setup: 4 teams, 6 Pokemon each, first pick', async () => {
    await page.getByLabel(/^Teams/).fill('4')
    await page.getByLabel(/^Pokémon per team/).fill('6')
    await page.getByLabel('Your draft slot').click()
    await page.getByRole('option', { name: 'Pick 1', exact: true }).click()
    await proof('setup')
    await page.getByRole('button', { name: 'Start mock draft' }).click()
    await expect(yourPick).toContainText('Round 1 of 6 · Pick 1')
  })

  await test.step('search and type filter', async () => {
    const search = page.getByRole('textbox', { name: 'Search Pokémon' })
    await search.fill('zzzz')
    await expect(page.getByText('No Pokémon match.')).toBeVisible()
    await search.fill('')
    await page.getByRole('combobox', { name: 'Filter by type' }).selectOption('dragon')
    const rows = page.locator('button[aria-label^="Draft "]')
    expect(await rows.count()).toBeGreaterThan(0)
    expect(await rows.filter({ hasText: /dragon/i }).count()).toBe(await rows.count())
    await proof('pool-filtered')
    await page.getByRole('combobox', { name: 'Filter by type' }).selectOption('')
  })

  let first = ''
  await test.step('my pick lands in my team and costs its price', async () => {
    const before = parseInt(await budget.innerText(), 10)
    const card = legal.first()
    first = (await card.locator('.font-medium').innerText()).trim()
    const cost = parseInt((await card.innerText()).match(/(\d+) pts/)![1], 10)
    await proof('before-pick')
    await card.click()
    await expect(page.getByText('Your team (1/6)')).toBeVisible()
    await expect(budget).toHaveText(`${before - cost} pts left`)
    await expect(feed.getByRole('listitem').filter({ hasText: '#1' }).first()).toContainText(first)
    await proof('after-pick')
  })

  await test.step('a reload resumes the same draft', async () => {
    await page.reload()
    await expect(page.getByText('Your team (1/6)')).toBeVisible()
    await expect(page.getByRole('listitem').filter({ hasText: first }).first()).toBeVisible()
  })

  await test.step('finish the draft', async () => {
    for (let pick = 2; pick <= 6; pick++) {
      await expect(yourPick).toBeVisible({ timeout: 20_000 })
      await legal.first().click()
      if (pick < 6) await expect(page.getByText(`Your team (${pick}/6)`)).toBeVisible()
    }
    await expect(page.getByRole('button', { name: 'Copy Showdown paste' })).toBeVisible({ timeout: 20_000 })
  })

  await test.step('recap: my six, Team HQ, paste, link to a real draft', async () => {
    await expect(page.getByText(/^\d+ of \d+ points spent$/)).toBeVisible()
    await expect(page.getByRole('region', { name: /^Team HQ/ })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Run this draft with friends' })).toHaveAttribute('href', '/create-draft?format=vgc-reg-md')
    await proof('recap')
    await page.getByRole('button', { name: 'Copy Showdown paste' }).click()
    await expect(page.getByText('Showdown paste copied')).toBeVisible()
    const paste = await page.evaluate(() => navigator.clipboard.readText())
    expect(paste.match(/Ability:/g) ?? paste.trim().split(/\n\s*\n/)).toHaveLength(6)
  })

  await test.step('try again starts over, quit returns to setup', async () => {
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByText('Your team (0/6)')).toBeVisible()
    await page.getByRole('button', { name: 'Quit' }).click()
    await expect(page.getByRole('button', { name: 'Start mock draft' })).toBeVisible()
    await page.reload()
    await expect(page.getByRole('button', { name: 'Start mock draft' })).toBeVisible()
    await proof('quit')
  })
})

import { test, expect } from '@playwright/test'
import { shot, signInPlayers, printErrors } from './helpers'

/**
 * 4 real accounts play a single-elimination knockout tournament: player 1 creates it on
 * /create-tournament, the rest join by room code on /join-tournament, the host starts it on
 * /tournament/[id] and records every result through the Record Result dialog. The bracket must
 * advance through two semi-finals to a final and a champion, and a non-host player must see it.
 * Accounts and safety rules: see multi-player-draft.spec.ts and docs/LOCAL_E2E.md.
 */

const SECRET = process.env.E2E_CLERK_SECRET_KEY ?? ''
const PLAYERS = 4

test.skip(!SECRET, 'E2E_CLERK_SECRET_KEY not set')
test.skip(!!SECRET && !SECRET.startsWith('sk_test_'), 'E2E_CLERK_SECRET_KEY must be a Clerk development key (sk_test_)')
test.setTimeout(10 * 60_000)

test('4 accounts play a knockout tournament to a champion', async ({ browser }) => {
  const { pages, errors } = await signInPlayers(browser, PLAYERS, SECRET)
  const [host, ...guests] = pages
  try {
    // Create through the wizard: regulation, then settings.
    await host.goto('/create-tournament')
    await host.locator('button', { hasText: 'Current format' }).first().click()
    await host.getByRole('button', { name: /^Next/ }).click()
    await host.locator('#tournament-name').fill('E2E Knockout')
    await host.getByRole('combobox').filter({ hasText: /Best of/ }).click()
    await host.getByRole('option', { name: 'Best of 1' }).click()
    const create = host.getByRole('button', { name: 'Create Tournament' })
    for (let i = 0; i < 4 && !(await create.isVisible().catch(() => false)); i++) await host.getByRole('button', { name: /^Next/ }).click()
    await create.click()
    await host.waitForURL(/\/tournament\/[0-9a-f-]{36}/, { timeout: 30_000 })
    const tournamentPath = new URL(host.url()).pathname
    const codeEl = host.getByText(/^[A-Z0-9]{6}$/).first()
    await codeEl.waitFor({ state: 'visible', timeout: 30_000 })
    const code = (await codeEl.innerText()).trim()
    console.log(`[create] tournament ${tournamentPath} room ${code}`)

    for (const [i, g] of guests.entries()) {
      await g.goto('/join-tournament')
      await g.locator('#room-code').fill(code)
      await g.locator('#player-name').fill(`E2E P${i + 2}`)
      await g.getByRole('button', { name: 'Join Tournament' }).click()
      await g.waitForURL(new RegExp(tournamentPath), { timeout: 30_000 })
      console.log(`[join] p${i + 2} joined`)
    }

    // The host lobby shows all four players without a reload, then the host starts.
    const start = host.getByRole('button', { name: /Start Tournament \(4 players\)/ })
    await expect(start, 'host lobby counts 4 players live').toBeVisible({ timeout: 30_000 })
    await start.click()
    console.log('[start] clicked')

    const champion = host.getByText('wins the tournament!')
    const record = host.getByRole('button', { name: 'Record Result' })
    let recorded = 0
    for (let m = 1; m <= 3; m++) {
      await expect(record.first(), `match ${m} can be recorded`).toBeVisible({ timeout: 30_000 })
      await record.first().click()
      const dialog = host.getByRole('dialog')
      // Game 1 winner: the home team (first of the two team buttons).
      const teamBtns = dialog.locator('.grid.grid-cols-2 > button')
      const names = (await teamBtns.allInnerTexts()).map((t) => t.trim())
      const winnerName = names[0]
      await teamBtns.first().click()
      await dialog.getByRole('button', { name: 'Next: Pokemon KOs' }).click()
      await dialog.getByRole('button', { name: 'Next: Confirm' }).click()
      const submit = dialog.getByRole('button', { name: /^Submit (My )?Result$/ })
      const ownMatch = (await submit.innerText()).includes('My')
      await submit.click()
      if (ownMatch) {
        // The host plays in this match: the app wants the opponent to submit the same result.
        await expect(dialog.getByText('Result submitted!'), `match ${m}: host result waits for the opponent`).toBeVisible({ timeout: 30_000 })
        await dialog.getByRole('button', { name: 'Close' }).first().click()
        const opp = guests.find((_, i) => names.includes(`E2E P${i + 2}`))
        expect(opp, `match ${m}: opponent of the host among ${names.join(' / ')}`).toBeTruthy()
        await opp!.goto(tournamentPath)
        await opp!.getByRole('button', { name: 'View Matchup' }).first().click()
        await opp!.getByRole('button', { name: 'Record Match Result' }).click()
        await opp!.getByRole('dialog').getByRole('button', { name: winnerName, exact: true }).first().click()
        await opp!.getByRole('dialog').getByRole('button', { name: /^(Submit|Confirm) Result/ }).click()
        await expect(opp!.getByText('Result Confirmed').first(), `match ${m}: opponent confirmed, bracket advanced`).toBeVisible({ timeout: 30_000 })
      } else {
        await expect(host.getByText('Bracket updated').first(), `match ${m} recorded`).toBeVisible({ timeout: 30_000 })
        const close = dialog.getByRole('button', { name: /^(Done|Close)$/ }).first()
        if (await close.isVisible().catch(() => false)) await close.click()
      }
      await expect(dialog).toBeHidden({ timeout: 10_000 })
      recorded++
      console.log(`[report] match ${m} (${names.join(' v ')}): ${winnerName} won${ownMatch ? ', confirmed by the opponent' : ''}`)
      // The host's bracket updates without a reload: the played match leaves the open list (the final opens after both semi-finals).
      await expect(record, `open matches on the host screen after match ${m}`).toHaveCount(m < 3 ? 1 : 0, { timeout: 30_000 })
      if (m < 3) await expect(champion, `no champion after ${m} of 3 matches`).toBeHidden()
    }
    expect(recorded).toBe(3)
    await expect(champion, 'host sees the champion').toBeVisible({ timeout: 30_000 })
    const banner = (await champion.locator('..').innerText()).replace(/\s+/g, ' ').trim()
    console.log(`[champion] host: ${banner}`)
    await shot(host, 'tournament-host-champion')

    // Every other player's open page shows the champion without a reload.
    for (const [i, g] of guests.entries()) await expect(g.getByText('wins the tournament!'), `p${i + 2} sees the champion live`).toBeVisible({ timeout: 30_000 })
    // A non-host player sees the same champion on a fresh load.
    const viewer = guests[0]
    await viewer.goto(tournamentPath)
    await expect(viewer.getByText('wins the tournament!'), 'non-host player sees the champion').toBeVisible({ timeout: 30_000 })
    expect((await viewer.getByText('wins the tournament!').locator('..').innerText()).replace(/\s+/g, ' ').trim()).toBe(banner)
    await expect(viewer.getByRole('button', { name: 'Record Result' }), 'non-host cannot record results').toHaveCount(0)
    await shot(viewer, 'tournament-p2-champion')
    console.log('[done] non-host sees the champion')
    printErrors(errors)
  } catch (e) {
    for (const [j, p] of pages.entries()) await shot(p, `err-tournament-p${j + 1}`)
    printErrors(errors)
    throw e
  }
})

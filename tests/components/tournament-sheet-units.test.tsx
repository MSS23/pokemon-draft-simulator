import { afterEach, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TeamSheetModal } from '@/components/tournament/TeamSheetModal'
import { TeamSheetView } from '@/components/tournament/TeamSheetView'
import { TeamSheetService } from '@/lib/teamsheet-service'
import { parsePokePaste } from '@/lib/pokepaste-parser'

vi.mock('@/lib/supabase', () => ({ supabase: null }))
vi.mock('@/lib/notifications', () => ({ notify: { success: vi.fn(), error: vi.fn() } }))

afterEach(() => vi.restoreAllMocks())

it.each(['SPs', 'EVs'])('preserves imported %s for the owner and hides spreads from open sheets', async unit => {
  const user = userEvent.setup()
  const submit = vi.spyOn(TeamSheetService, 'submitTeamSheet').mockResolvedValue(undefined)
  const modal = render(
    <TeamSheetModal isOpen draftId="draft" teamId="owner" onClose={vi.fn()} onSubmitted={vi.fn()} />
  )
  await user.click(screen.getByRole('button', { name: /Import from Pokepaste/ }))
  expect(screen.getByText(/access to room data/)).toBeVisible()
  await user.click(screen.getByLabelText(/Paste a Pokepaste/))
  await user.paste(`Pikachu @ Light Ball
Ability: Static
${unit}: 32 SpA / 32 Spe
IVs: 0 Atk
Timid Nature
- Thunderbolt`)
  await user.click(screen.getByRole('button', { name: 'Import' }))
  await user.click(screen.getByRole('button', { name: 'Submit Team Sheet' }))
  expect(submit).toHaveBeenCalledOnce()
  const sheet = submit.mock.calls[0][2]
  modal.unmount()
  const ownerPaste = TeamSheetService.toPokepaste(sheet, true)
  expect(ownerPaste).toContain(`${unit}: `)
  expect(parsePokePaste(ownerPaste)[0].statSystem).toBe(unit === 'SPs' ? 'sp' : undefined)
  const props = { isOpen: true, sheet, playerName: 'Ash', onClose: vi.fn() }
  const view = render(<TeamSheetView {...props} isOwner />)
  expect(screen.getByText(new RegExp(`^${unit}:`))).toBeTruthy()
  view.rerender(<TeamSheetView {...props} />)
  expect(screen.queryByText(/SPs:|EVs:|IVs:|Timid/)).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Copy' }))
  const openPaste = await navigator.clipboard.readText()
  expect(openPaste).toContain('Thunderbolt')
  expect(openPaste).not.toMatch(/SPs:|EVs:|IVs:|Timid/)
})

it('allows a player to remove private stats before saving the open team sheet', async () => {
  const user = userEvent.setup()
  const submit = vi.spyOn(TeamSheetService, 'submitTeamSheet').mockResolvedValue(undefined)
  render(<TeamSheetModal isOpen draftId="draft" teamId="owner" onClose={vi.fn()} onSubmitted={vi.fn()} />)
  await user.click(screen.getByRole('button', { name: /Import from Pokepaste/ }))
  await user.click(screen.getByLabelText(/Paste a Pokepaste/))
  await user.paste('Pikachu @ Light Ball\nAbility: Static\nSPs: 32 Spe\nIVs: 0 Atk\nTimid Nature\n- Thunderbolt')
  await user.click(screen.getByRole('button', { name: 'Import' }))
  await user.click(screen.getByRole('button', { name: 'Remove private stats' }))
  await user.click(screen.getByRole('button', { name: 'Submit Team Sheet' }))
  const [mon] = submit.mock.calls[0][2]
  expect(mon).toMatchObject({ name: 'Pikachu', item: 'Light Ball', ability: 'Static' })
  expect(mon.moves[0]).toBe('Thunderbolt')
  for (const key of ['evs', 'ivs', 'nature', 'statSystem']) expect(mon).not.toHaveProperty(key)
})

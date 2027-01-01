import { act, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { PickRevealOverlay } from '@/components/draft/PickRevealOverlay'

const teams = (picked: string) => ['mine', 'theirs', 'third'].map((id, i) => ({ id, name: id, draftOrder: i + 1, picks: id === picked ? ['445'] : [] }))
const pokemon = [{ id: '445', name: 'garchomp', types: [], stats: {}, abilities: [], sprite: '', cost: 20, isLegal: true }] as never

it.each([
  ['another team picks', 'theirs', false, true],
  ['that pick puts the viewer on the clock', 'theirs', true, false],
  ['the viewer picked', 'mine', false, false],
])('covers the room only when it is somebody else’s moment: %s', async (_, picker, viewerOnClock, covers) => {
  const ui = (picked: string, onClock: boolean) =>
    <PickRevealOverlay enabled teams={teams(picked)} pokemon={pokemon} viewerTeamId="mine" viewerOnClock={onClock} />
  const { container, rerender } = render(ui('', false))
  await act(async () => { rerender(ui(picker, viewerOnClock)) })
  expect(screen.getByRole('status')).toHaveTextContent(/garchomp/i)
  expect(!!container.querySelector('.fixed')).toBe(covers)
})

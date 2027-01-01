import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({
  success: vi.fn(), warning: vi.fn(), info: vi.fn(), error: vi.fn(),
}))
vi.mock('@/lib/notifications', () => ({ notify: h }))

import DraftControls from '@/components/draft/DraftControls'
import { canUndoLastPick, draftStatusBadgeLabel } from '@/utils/draft'

const teams = [
  { id: 't1', name: 'A', userName: 'a', draftOrder: 1, picks: ['25'] },
  { id: 't2', name: 'B', userName: 'b', draftOrder: 2, picks: [] },
]

function renderControls(props: Partial<React.ComponentProps<typeof DraftControls>> = {}) {
  return render(
    <DraftControls
      draftStatus="drafting"
      currentTurn={2}
      totalTeams={2}
      currentTeam="t2"
      teams={teams}
      isHost
      onStartDraft={vi.fn()}
      onPauseDraft={vi.fn()}
      onResumeDraft={vi.fn()}
      onEndDraft={vi.fn()}
      onSetTimer={vi.fn()}
      {...props}
    />
  )
}

beforeEach(() => {
  Object.values(h).forEach(fn => fn.mockReset())
})

describe('Pause / Resume (L3)', () => {
  it('toasts "Draft Paused" only after the pause resolves', async () => {
    let resolve!: () => void
    const onPauseDraft = vi.fn(() => new Promise<void>(r => { resolve = r }))
    renderControls({ onPauseDraft })
    fireEvent.click(screen.getByRole('button', { name: 'Pause draft' }))
    expect(onPauseDraft).toHaveBeenCalledTimes(1)
    expect(h.warning).not.toHaveBeenCalled()
    // second click while in flight is ignored
    fireEvent.click(screen.getByRole('button', { name: 'Pause draft' }))
    expect(onPauseDraft).toHaveBeenCalledTimes(1)
    resolve()
    await waitFor(() => expect(h.warning).toHaveBeenCalledWith('Draft Paused', expect.any(String)))
  })

  it('shows no success toast when the pause fails', async () => {
    const onPauseDraft = vi.fn().mockRejectedValue(new Error('Only an active draft can be paused'))
    renderControls({ onPauseDraft })
    fireEvent.click(screen.getByRole('button', { name: 'Pause draft' }))
    await waitFor(() => expect(onPauseDraft).toHaveBeenCalled())
    await new Promise(r => setTimeout(r, 0))
    expect(h.warning).not.toHaveBeenCalled()
  })

  it('a paused draft shows Resume (not Pause) and the Paused badge label', () => {
    renderControls({ draftStatus: 'paused' })
    expect(screen.getByRole('button', { name: /Resume/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Pause draft' })).toBeNull()
    expect(draftStatusBadgeLabel('paused')).toBe('Paused')
    expect(draftStatusBadgeLabel('completed')).toBe('Done')
  })
})

describe('Host toolbar width', () => {
  it('gives Pause, End and Resume one minimum width and a visible word, so nothing moves on a pause', () => {
    const { unmount } = renderControls()
    for (const [name, text] of [['Pause draft', 'Pause'], ['End draft', 'End']]) {
      const button = screen.getByRole('button', { name })
      expect(button).toHaveTextContent(text)
      expect(button.className).toMatch(/\bmin-w-24\b/)
    }
    unmount()
    renderControls({ draftStatus: 'paused' })
    expect(screen.getByRole('button', { name: /Resume/ }).className).toMatch(/\bmin-w-24\b/)
  })
})

describe('Undo (L4)', () => {
  it('canUndoLastPick is false when allowUndos is off, even with picks', () => {
    expect(canUndoLastPick(false, teams)).toBe(false)
    expect(canUndoLastPick(undefined, teams)).toBe(false)
    expect(canUndoLastPick(true, teams)).toBe(true)
    expect(canUndoLastPick(true, [{ picks: [] }])).toBe(false)
  })

  it('no Undo button when undos are disabled', () => {
    renderControls({ canUndo: canUndoLastPick(false, teams), onUndoLastPick: vi.fn() })
    expect(screen.queryByRole('button', { name: /Undo/ })).toBeNull()
  })

  it('a failed undo shows no "Pick Undone" toast', async () => {
    const onUndoLastPick = vi.fn().mockRejectedValue(new Error('Undo is not enabled for this draft'))
    renderControls({ canUndo: true, onUndoLastPick })
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Undo Pick' }))
    await waitFor(() => expect(onUndoLastPick).toHaveBeenCalled())
    await new Promise(r => setTimeout(r, 0))
    expect(h.success).not.toHaveBeenCalledWith('Pick Undone', expect.anything())
  })

  it('a successful undo shows one "Pick Undone" toast', async () => {
    const onUndoLastPick = vi.fn().mockResolvedValue(undefined)
    renderControls({ canUndo: true, onUndoLastPick })
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Undo Pick' }))
    await waitFor(() => expect(h.success).toHaveBeenCalledWith('Pick Undone', expect.any(String)))
    expect(h.success).toHaveBeenCalledTimes(1)
  })
})

describe('End with short rosters', () => {
  it('names the short teams in the dialog and ends after the confirmation', async () => {
    const onEndDraft = vi.fn()
    renderControls({ onEndDraft, maxPokemonPerTeam: 1 })
    fireEvent.click(screen.getByRole('button', { name: 'End draft' }))
    expect(await screen.findByText(/Not full yet: B \(0 of 1\)\..*these rosters stay short/)).toBeTruthy()
    expect(onEndDraft).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'End Draft' }))
    await waitFor(() => expect(onEndDraft).toHaveBeenCalledTimes(1))
    expect(h.error).not.toHaveBeenCalled()
  })
})

describe('Skip nomination', () => {
  it('asks first, then runs; absent without the handler', async () => {
    const onSkipNomination = vi.fn()
    const { unmount } = renderControls({ onSkipNomination })
    fireEvent.click(screen.getByRole('button', { name: 'Skip nomination' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Skip Nomination' }))
    await waitFor(() => expect(h.warning).toHaveBeenCalledWith('Nomination Skipped', expect.any(String)))
    expect(onSkipNomination).toHaveBeenCalledExactlyOnceWith(2)
    unmount()
    renderControls({ onAdvanceTurn: vi.fn() })
    expect(screen.queryByRole('button', { name: 'Skip nomination' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Skip' })).toBeTruthy()
  })
})

describe('Host tools on phones', () => {
  const open = () => fireEvent.keyDown(screen.getByRole('button', { name: 'Host tools' }), { key: 'Enter' })

  it('lists every host action and ends the draft only after a confirmation', async () => {
    const onEndDraft = vi.fn(), onPingCurrentPlayer = vi.fn()
    renderControls({
      onEndDraft, onPingCurrentPlayer, onUndoLastPick: vi.fn(), canUndo: true, onAdvanceTurn: vi.fn(),
      teams: teams.map(t => ({ ...t, picks: ['1'] })), maxPokemonPerTeam: 1,
    })
    open()
    const items = (await screen.findAllByRole('menuitem')).map(i => i.textContent?.trim())
    expect(items).toEqual(['Ping player on the clock', 'Undo last pick', 'Skip this turn', 'Pause draft', 'Timer and settings', 'End draft'])
    fireEvent.click(screen.getByRole('menuitem', { name: 'End draft' }))
    expect(onEndDraft).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: 'End Draft' }))
    await waitFor(() => expect(onEndDraft).toHaveBeenCalledTimes(1))
  })

  it('has no menu in the lobby, where the host bar shows', () => {
    renderControls({ draftStatus: 'waiting' })
    expect(screen.queryByRole('button', { name: 'Host tools' })).toBeNull()
  })
})

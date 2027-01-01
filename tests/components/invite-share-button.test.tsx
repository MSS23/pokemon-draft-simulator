import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const { inviteCopied, success, error } = vi.hoisted(() => ({
  inviteCopied: vi.fn(), success: vi.fn(), error: vi.fn(),
}))
vi.mock('@/lib/analytics', () => ({ analytics: { inviteCopied } }))
vi.mock('@/lib/notifications', () => ({ notify: { success, error } }))

import { InviteShareButton, discordInviteText, inviteUrl } from '@/components/draft/InviteShareButton'

describe('InviteShareButton', () => {
  let writeText: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.clearAllMocks()
    writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  })

  it('builds the join link with the upper-cased code', () => {
    expect(inviteUrl('https://draftpokemon.com', 'abc123')).toBe('https://draftpokemon.com/join-draft?code=ABC123')
  })

  it('Discord text has the link, code, format, seats and the account note', () => {
    const text = discordInviteText({
      url: 'https://x.test/join-draft?code=ABC123', roomCode: 'abc123',
      formatName: 'Champions Reg M-C', draftType: 'snake', maxTeams: 8, seatsFilled: 3,
    })
    const lines = text.split('\n')
    expect(lines).toContain('Champions Reg M-C · Snake draft · 3/8 seats filled')
    expect(text).toContain('`ABC123`')
    expect(text).toMatch(/account/i)
    expect(lines[lines.length - 1]).toBe('https://x.test/join-draft?code=ABC123')
  })

  it('copies the link and fires invite_copied with channel link', async () => {
    render(<InviteShareButton draftId="d1" roomCode="abc123" maxTeams={8} />)
    await userEvent.click(screen.getByRole('button', { name: /copy invite link/i }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/join-draft?code=ABC123`))
    expect(inviteCopied).toHaveBeenCalledWith({ draftId: 'd1', roomCode: 'abc123', channel: 'link' })
  })

  it('copies the Discord text and fires invite_copied with channel discord', async () => {
    render(<InviteShareButton draftId="d1" roomCode="abc123" draftType="auction" maxTeams={6} />)
    await userEvent.click(screen.getByRole('button', { name: /copy for discord/i }))
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(writeText.mock.calls[0][0]).toContain('Auction draft · 6 seats')
    expect(inviteCopied).toHaveBeenCalledWith({ draftId: 'd1', roomCode: 'abc123', channel: 'discord' })
  })

  it('does not fire analytics when the copy fails', async () => {
    writeText.mockRejectedValue(new Error('denied'))
    render(<InviteShareButton draftId="d1" roomCode="abc123" maxTeams={6} />)
    await userEvent.click(screen.getByRole('button', { name: /copy invite link/i }))
    await waitFor(() => expect(error).toHaveBeenCalled())
    expect(inviteCopied).not.toHaveBeenCalled()
  })

  it('does not trigger a parent click handler', async () => {
    const parent = vi.fn()
    render(<div onClick={parent}><InviteShareButton draftId="d1" roomCode="abc123" maxTeams={6} /></div>)
    await userEvent.click(screen.getByRole('button', { name: /copy invite link/i }))
    expect(parent).not.toHaveBeenCalled()
  })
})

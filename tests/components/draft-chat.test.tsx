import { describe, it, expect, vi } from 'vitest'
import { useState } from 'react'
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { DraftChatDock, DraftChatPanel, DraftChatToggle } from '@/components/draft/DraftChat'
import { getChatAccess, isChatWritable, type ChatMessage } from '@/lib/draft-chat'
import type { DraftChatState } from '@/hooks/useDraftChat'

const msg = (id: string, sender: string, message: string): ChatMessage =>
  ({ id, draft_id: 'd1', sender_id: sender, sender_name: sender.toUpperCase(), message, created_at: '2026-11-29T10:00:00Z' })

function fakeChat(over: Partial<DraftChatState> = {}): DraftChatState {
  return {
    messages: [msg('a', 'them', 'hello'), msg('b', 'me', 'hi back')],
    unreadCount: 0, mutedSenders: [], isLoading: false, isSending: false, error: null,
    send: vi.fn(async () => true), remove: vi.fn(async () => {}), toggleMute: vi.fn(),
    markRead: vi.fn(), clearError: vi.fn(),
    ...over,
  }
}

const panel = (props: Partial<React.ComponentProps<typeof DraftChatPanel>> = {}) =>
  render(<DraftChatPanel chat={fakeChat()} access="member" userId="me" isHost={false} writable {...props} />)

describe('getChatAccess (mirrors is_draft_chat_member)', () => {
  const participants = [
    { userId: 'player', team_id: 't1' },
    { userId: 'spectator', team_id: null },
  ]
  it('players and the host are members; spectators are hidden; guests get the prompt', () => {
    expect(getChatAccess({ signedInUserId: 'player', hostId: 'host', participants })).toBe('member')
    expect(getChatAccess({ signedInUserId: 'host', hostId: 'host', participants })).toBe('member')
    expect(getChatAccess({ signedInUserId: 'spectator', hostId: 'host', participants })).toBe('hidden')
    expect(getChatAccess({ signedInUserId: 'stranger', hostId: 'host', participants })).toBe('hidden')
    expect(getChatAccess({ signedInUserId: null, hostId: 'host', participants })).toBe('guest')
  })
  it('is writable in lobby, drafting and paused only', () => {
    expect(['waiting', 'drafting', 'paused', 'completed'].map(isChatWritable)).toEqual([true, true, true, false])
  })
})

describe('DraftChatPanel', () => {
  it('lobby composer sends on submit and shows a character counter', async () => {
    const chat = fakeChat()
    panel({ chat })
    const box = screen.getByLabelText('Chat message')
    fireEvent.change(box, { target: { value: 'ready?' } })
    expect(screen.getByLabelText('Characters left')).toHaveTextContent('274')
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await waitFor(() => expect(chat.send).toHaveBeenCalledWith('ready?'))
    await waitFor(() => expect(box).toHaveValue(''))
  })

  it('disables send when over 280 characters', () => {
    panel()
    fireEvent.change(screen.getByLabelText('Chat message'), { target: { value: 'x'.repeat(281) } })
    expect(screen.getByLabelText('Characters left')).toHaveTextContent('-1')
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()
  })

  it('shows send errors such as the rate limit', () => {
    panel({ chat: fakeChat({ error: "You're sending too fast." }) })
    expect(screen.getByRole('alert')).toHaveTextContent("You're sending too fast.")
  })

  it('spectators see no chat at all', () => {
    const { container } = panel({ access: 'hidden' })
    expect(container).toBeEmptyDOMElement()
  })

  it('completed draft is read-only but keeps history', () => {
    panel({ writable: false })
    expect(screen.getByText('hello')).toBeInTheDocument()
    expect(screen.queryByLabelText('Chat message')).not.toBeInTheDocument()
    expect(screen.getByText(/Chat is read-only/)).toBeInTheDocument()
  })

  it('players can delete only their own messages; the host can delete any', () => {
    const chat = fakeChat()
    const { unmount } = panel({ chat })
    expect(screen.queryByRole('button', { name: 'Delete message from THEM' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Delete message from you' }))
    expect(chat.remove).toHaveBeenCalledWith('b')
    unmount()

    const hostChat = fakeChat()
    panel({ chat: hostChat, isHost: true, userId: 'host' })
    fireEvent.click(screen.getByRole('button', { name: 'Delete message from THEM' }))
    expect(hostChat.remove).toHaveBeenCalledWith('a')
  })

  it('read-only room shows no delete controls, even for the host', () => {
    panel({ writable: false })
    expect(screen.queryByRole('button', { name: /Delete message/ })).not.toBeInTheDocument()
    cleanup()
    panel({ writable: false, isHost: true, userId: 'host' })
    expect(screen.queryByRole('button', { name: /Delete message/ })).not.toBeInTheDocument()
  })

  it('local mute hides that sender', () => {
    const chat = fakeChat({ mutedSenders: ['them'] })
    panel({ chat })
    expect(screen.queryByText('hello')).not.toBeInTheDocument()
    expect(screen.getByText(/1 message from muted players hidden/)).toBeInTheDocument()
  })

  it('guests see a sign-in prompt instead of messages', () => {
    const onSignIn = vi.fn()
    panel({ access: 'guest', onSignIn })
    expect(screen.getByText('Sign in to chat.')).toBeInTheDocument()
    expect(screen.queryByText('hello')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(onSignIn).toHaveBeenCalled()
  })
})

describe('mobile sheet / drawer toggle', () => {
  function Harness({ unread }: { unread: number }) {
    const [open, setOpen] = useState(false)
    return (
      <>
        <DraftChatToggle unreadCount={unread} isOpen={open} onToggle={() => setOpen(o => !o)} />
        <DraftChatDock isOpen={open} onClose={() => setOpen(false)}>
          <p>chat body</p>
        </DraftChatDock>
      </>
    )
  }

  it('opens and closes the sheet from the data-chat-toggle button and shows the unread badge while closed', () => {
    render(<Harness unread={3} />)
    const toggle = screen.getByRole('button', { name: 'Draft chat, 3 unread' })
    expect(toggle).toHaveAttribute('data-chat-toggle')
    expect(toggle).toHaveTextContent('3')
    expect(screen.queryByText('chat body')).not.toBeInTheDocument()

    fireEvent.click(toggle)
    expect(screen.getByText('chat body')).toBeInTheDocument()
    expect(screen.getByTestId('draft-chat-dock')).toHaveClass('translate-y-0')
    expect(toggle).not.toHaveTextContent('3')

    fireEvent.click(screen.getByRole('button', { name: 'Close chat' }))
    expect(screen.queryByText('chat body')).not.toBeInTheDocument()
  })
})

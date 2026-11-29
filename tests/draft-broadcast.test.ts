import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => {
  const state = { channels: [] as Array<{ topic: string; state: string; send: ReturnType<typeof vi.fn> }> }
  const supabase = {
    getChannels: () => state.channels,
    channel: vi.fn(),
    removeChannel: vi.fn(),
  }
  return { state, supabase }
})

vi.mock('@/lib/supabase', () => ({ supabase: h.supabase }))

import { broadcastOnDraftChannel } from '@/lib/draft-broadcast'

const DRAFT = '11111111-1111-1111-1111-111111111111'

describe('broadcastOnDraftChannel (L2)', () => {
  beforeEach(() => {
    h.state.channels = []
    h.supabase.channel.mockReset()
    h.supabase.removeChannel.mockReset()
  })

  it('sends on the live channel once it has joined', async () => {
    const send = vi.fn().mockResolvedValue('ok')
    h.state.channels = [{ topic: `realtime:draft:${DRAFT}`, state: 'joined', send }]
    await broadcastOnDraftChannel(DRAFT, 'pick_made', { a: 1 })
    expect(send).toHaveBeenCalledWith({ type: 'broadcast', event: 'pick_made', payload: { a: 1 } })
    expect(h.supabase.removeChannel).not.toHaveBeenCalled()
  })

  it('does not send before the live channel is SUBSCRIBED', async () => {
    const send = vi.fn()
    h.state.channels = [{ topic: `realtime:draft:${DRAFT}`, state: 'joining', send }]
    await broadcastOnDraftChannel(DRAFT, 'pick_made', {})
    expect(send).not.toHaveBeenCalled()
  })

  it('never creates a throwaway channel (no REST broadcast fallback)', async () => {
    await broadcastOnDraftChannel(DRAFT, 'draft_deleted', {})
    expect(h.supabase.channel).not.toHaveBeenCalled()
    expect(h.supabase.removeChannel).not.toHaveBeenCalled()
  })
})

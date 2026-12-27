import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
vi.mock('@/lib/supabase', () => ({
  supabase: { getChannels: vi.fn(), channel: vi.fn(), removeChannel: vi.fn() },
  prepareRealtimeAuth: vi.fn().mockResolvedValue({ signedIn: true, token: 'token' }),
}))
import { supabase, prepareRealtimeAuth } from '@/lib/supabase'
import { broadcastLeagueUpdate } from '@/lib/league-broadcast'
const db = vi.mocked(supabase!)
beforeEach(() => { vi.clearAllMocks(); db.getChannels.mockReturnValue([]) })
afterEach(() => vi.useRealTimers())
const temporary = (status?: string) => {
  const send = vi.fn().mockResolvedValue('ok')
  const channel = { send, subscribe: vi.fn((cb: (s: string) => void) => { if (status) cb(status) }) }
  db.channel.mockReturnValue(channel as never)
  return channel
}
describe('league broadcast ownership', () => {
  it('delivers from a page with no existing subscription and removes only its temporary channel', async () => {
    const channel = temporary('SUBSCRIBED')
    await broadcastLeagueUpdate('league-trades:L', { event: 'completed' })
    expect(prepareRealtimeAuth).toHaveBeenCalled()
    expect(db.channel).toHaveBeenCalledWith('league-trades:L', { config: { private: true } })
    expect(channel.send).toHaveBeenCalledWith({ type: 'broadcast', event: 'trade_update', payload: { event: 'completed' } })
    expect(db.removeChannel).toHaveBeenCalledExactlyOnceWith(channel)
  })
  it.each(['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'])('cleans up failed temporary subscription %s', async status => {
    const channel = temporary(status)
    await broadcastLeagueUpdate('league-trades:L', {})
    expect(channel.send).not.toHaveBeenCalled()
    expect(db.removeChannel).toHaveBeenCalledExactlyOnceWith(channel)
  })
  it('bounds an unresponsive subscription to five seconds', async () => {
    vi.useFakeTimers()
    const channel = temporary()
    const pending = broadcastLeagueUpdate('league-trades:L', {})
    await vi.advanceTimersByTimeAsync(5000)
    await pending
    expect(db.removeChannel).toHaveBeenCalledExactlyOnceWith(channel)
  })
  it('never removes an existing page subscription', async () => {
    const send = vi.fn().mockResolvedValue('ok')
    db.getChannels.mockReturnValue([{ topic: 'realtime:league-trades:L', state: 'joined', send } as never])
    await broadcastLeagueUpdate('league-trades:L', {})
    expect(send).toHaveBeenCalled()
    expect(db.channel).not.toHaveBeenCalled()
    expect(db.removeChannel).not.toHaveBeenCalled()
  })
})

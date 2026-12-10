import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'

type Row = { id: string; draft_id: string; sender_id: string; sender_name: string; message: string; created_at: string }
type Handler = (payload: { new?: unknown; old?: unknown }) => void

const h = vi.hoisted(() => {
  const state = {
    rows: [] as Row[],
    insertResult: { data: null as unknown, error: null as unknown },
    inserts: [] as unknown[],
    deletes: [] as string[],
    handlers: {} as Record<string, Handler>,
    channelTopics: [] as string[],
    channelOpts: [] as unknown[],
    subscribeCb: null as null | ((s: string) => void),
    fromCalls: 0,
    authCalls: 0,
    gate: null as null | Promise<void>,
    deleteRows: null as null | unknown[],
  }
  const channel = {
    on: (_type: string, filter: { event: string; filter?: string }, cb: Handler) => {
      state.handlers[filter.event] = cb
      return channel
    },
    subscribe: (cb: (s: string) => void) => { state.subscribeCb = cb; return channel },
    unsubscribe: async () => 'ok',
  }
  const supabase = {
    channel: (topic: string, opts: unknown) => { state.channelTopics.push(topic); state.channelOpts.push(opts); return channel },
    removeChannel: vi.fn(),
    from: () => {
      state.fromCalls++
      return {
        select: () => ({
          eq: () => ({ order: () => ({ limit: async () => {
            const snapshot = [...state.rows].reverse() // server state when the request ran
            if (state.gate) await state.gate
            return { data: snapshot, error: null }
          } }) }),
        }),
        insert: (row: unknown) => {
          state.inserts.push(row)
          return { select: () => ({ single: async () => state.insertResult }) }
        },
        delete: () => ({ eq: (_c: string, id: string) => ({ select: async () => {
          state.deletes.push(id)
          return { data: state.deleteRows ?? [{ id }], error: null }
        } }) }),
      }
    },
  }
  const notifyNewChatMessage = vi.fn()
  return { state, supabase, notifyNewChatMessage }
})

vi.mock('@/lib/supabase', () => ({
  supabase: h.supabase,
  prepareRealtimeAuth: async () => { h.state.authCalls++; return { token: 'jwt', signedIn: true } },
}))
vi.mock('@/lib/notification-service', () => ({ notificationService: { notifyNewChatMessage: h.notifyNewChatMessage } }))

import { useDraftChat, type UseDraftChatOptions } from '@/hooks/useDraftChat'

const DRAFT = 'd1'
const row = (id: string, sender: string, at: string, message = 'hey', draft = DRAFT): Row =>
  ({ id, draft_id: draft, sender_id: sender, sender_name: sender.toUpperCase(), message, created_at: at })
const hold = () => {
  let release = () => {}
  h.state.gate = new Promise<void>(r => { release = r })
  return () => { h.state.gate = null; release() }
}

const base: UseDraftChatOptions = { draftId: DRAFT, userId: 'me', senderName: 'Me', enabled: true, isOpen: false }
const setup = (opts: Partial<UseDraftChatOptions> = {}) =>
  renderHook((p: UseDraftChatOptions) => useDraftChat(p), { initialProps: { ...base, ...opts } })

beforeEach(() => {
  Object.assign(h.state, {
    rows: [], inserts: [], deletes: [], handlers: {}, channelTopics: [], channelOpts: [],
    subscribeCb: null, fromCalls: 0, authCalls: 0, insertResult: { data: null, error: null },
    gate: null, deleteRows: null,
  })
  window.localStorage.clear()
})

describe('useDraftChat', () => {
  it('fetches history and subscribes to the private chat:<uuid> topic after re-arming auth', async () => {
    h.state.rows = [row('a', 'them', '2026-11-29T10:00:00Z'), row('b', 'me', '2026-11-29T10:01:00Z')]
    const { result } = setup()
    await waitFor(() => expect(result.current.messages.map(m => m.id)).toEqual(['a', 'b']))
    expect(h.state.authCalls).toBe(1)
    expect(h.state.channelTopics).toEqual([`chat:${DRAFT}`])
    expect(h.state.channelOpts[0]).toEqual({ config: { private: true } })
    expect(Object.keys(h.state.handlers).sort()).toEqual(['DELETE', 'INSERT'])
  })

  it('does not fetch or subscribe when disabled (spectators, guests)', async () => {
    const { result } = setup({ enabled: false })
    await new Promise(r => setTimeout(r, 20))
    expect(h.state.fromCalls).toBe(0)
    expect(h.state.channelTopics).toEqual([])
    expect(result.current.messages).toEqual([])
  })

  it('applies live inserts (deduped) and deletes', async () => {
    const { result } = setup()
    await waitFor(() => expect(h.state.handlers.INSERT).toBeDefined())
    act(() => {
      h.state.handlers.INSERT({ new: row('x', 'them', '2026-11-29T10:02:00Z') })
      h.state.handlers.INSERT({ new: row('x', 'them', '2026-11-29T10:02:00Z') })
    })
    expect(result.current.messages.map(m => m.id)).toEqual(['x'])
    act(() => h.state.handlers.DELETE({ old: { id: 'x' } }))
    expect(result.current.messages).toEqual([])
  })

  it('counts unread from others since lastReadAt and notifies while closed', async () => {
    window.localStorage.setItem(`draft-chat:last-read:${DRAFT}`, '2026-11-29T10:00:30Z')
    h.state.rows = [row('a', 'them', '2026-11-29T10:00:00Z'), row('b', 'them', '2026-11-29T10:01:00Z'), row('c', 'me', '2026-11-29T10:02:00Z')]
    const { result, rerender } = setup()
    await waitFor(() => expect(result.current.unreadCount).toBe(1))

    act(() => h.state.handlers.INSERT({ new: row('d', 'them', '2026-11-29T10:03:00Z', 'gl') }))
    expect(result.current.unreadCount).toBe(2)
    expect(h.notifyNewChatMessage).toHaveBeenCalledWith('THEM', 'gl', false)

    rerender({ ...base, isOpen: true })
    await waitFor(() => expect(result.current.unreadCount).toBe(0))
    expect(window.localStorage.getItem(`draft-chat:last-read:${DRAFT}`)).toBe('2026-11-29T10:03:00Z')

    h.notifyNewChatMessage.mockClear()
    act(() => h.state.handlers.INSERT({ new: row('e', 'them', '2026-11-29T10:04:00Z') }))
    expect(h.notifyNewChatMessage).not.toHaveBeenCalled()
  })

  it('an open, empty room settles instead of re-rendering forever (React #185 in the live room)', async () => {
    let renders = 0
    // A real page render takes over 1 ms, so `now` differs on every pass.
    const slowRender = () => { const end = Date.now() + 2; while (Date.now() < end) { /* spin */ } }
    renderHook(() => {
      if (++renders > 100) throw new Error('useDraftChat render loop')
      slowRender()
      return useDraftChat({ ...base, isOpen: true })
    })
    await waitFor(() => expect(h.state.fromCalls).toBe(1))
    expect(renders).toBeLessThan(15)
  })

  it('mute hides a sender from the unread count and persists per draft', async () => {
    h.state.rows = [row('a', 'spam', '2026-11-29T10:00:00Z'), row('b', 'them', '2026-11-29T10:01:00Z')]
    const { result } = setup()
    await waitFor(() => expect(result.current.unreadCount).toBe(2))
    act(() => result.current.toggleMute('spam'))
    expect(result.current.unreadCount).toBe(1)
    expect(JSON.parse(window.localStorage.getItem(`draft-chat:muted:${DRAFT}`) ?? '[]')).toEqual(['spam'])
    act(() => h.state.handlers.INSERT({ new: row('c', 'spam', '2026-11-29T10:02:00Z') }))
    expect(h.notifyNewChatMessage).not.toHaveBeenCalled()
  })

  it('sends trimmed text and appends the returned row', async () => {
    h.state.insertResult = { data: row('n', 'me', '2026-11-29T10:05:00Z', 'hello'), error: null }
    const { result } = setup()
    await waitFor(() => expect(h.state.handlers.INSERT).toBeDefined())
    let ok = false
    await act(async () => { ok = await result.current.send('  hello  ') })
    expect(ok).toBe(true)
    expect(h.state.inserts[0]).toMatchObject({ draft_id: DRAFT, sender_id: 'me', sender_name: 'Me', message: 'hello', message_type: 'text' })
    expect(result.current.messages.map(m => m.id)).toEqual(['n'])
  })

  it('rejects empty and over-length text without calling the server', async () => {
    const { result } = setup()
    await waitFor(() => expect(h.state.handlers.INSERT).toBeDefined())
    await act(async () => { await result.current.send('   ') })
    expect(result.current.error).toBe('Type a message first.')
    await act(async () => { await result.current.send('x'.repeat(281)) })
    expect(result.current.error).toBe('Messages are limited to 280 characters.')
    expect(h.state.inserts).toHaveLength(0)
  })

  it('shows the rate-limit error from the trigger (PT429 / HTTP 429)', async () => {
    h.state.insertResult = { data: null, error: { code: 'PT429', message: "You're sending too fast.", hint: 'chat_rate_limited' } }
    const { result } = setup()
    await waitFor(() => expect(h.state.handlers.INSERT).toBeDefined())
    let ok = true
    await act(async () => { ok = await result.current.send('again') })
    expect(ok).toBe(false)
    expect(result.current.error).toBe("You're sending too fast.")
  })

  it('removes a message after a delete', async () => {
    h.state.rows = [row('a', 'them', '2026-11-29T10:00:00Z')]
    const { result } = setup()
    await waitFor(() => expect(result.current.messages).toHaveLength(1))
    await act(async () => { await result.current.remove('a') })
    expect(h.state.deletes).toEqual(['a'])
    expect(result.current.messages).toEqual([])
  })

  it('reports a delete the server refused (0 rows under RLS) and keeps the message', async () => {
    h.state.rows = [row('a', 'me', '2026-11-29T10:00:00Z')]
    h.state.deleteRows = []
    const { result } = setup()
    await waitFor(() => expect(result.current.messages).toHaveLength(1))
    await act(async () => { await result.current.remove('a') })
    expect(result.current.messages.map(m => m.id)).toEqual(['a'])
    expect(result.current.error).toBe('Could not delete message.')
  })

  it('reconnect drops a message deleted while disconnected', async () => {
    h.state.rows = [row('a', 'them', '2026-11-29T10:00:00Z'), row('b', 'them', '2026-11-29T10:01:00Z')]
    const { result } = setup()
    await waitFor(() => expect(result.current.messages.map(m => m.id)).toEqual(['a', 'b']))
    // 'b' is deleted while offline: no DELETE event ever arrives.
    h.state.rows = [h.state.rows[0]]
    act(() => h.state.subscribeCb?.('CLOSED'))
    act(() => h.state.subscribeCb?.('SUBSCRIBED'))
    await waitFor(() => expect(result.current.messages.map(m => m.id)).toEqual(['a']))
  })

  it('replays live inserts and deletes received while the history fetch was in flight', async () => {
    h.state.rows = [row('a', 'them', '2026-11-29T10:00:00Z'), row('b', 'them', '2026-11-29T10:01:00Z')]
    const { result } = setup()
    await waitFor(() => expect(result.current.messages).toHaveLength(2))
    const release = hold()
    act(() => h.state.subscribeCb?.('SUBSCRIBED')) // refetch starts; its snapshot still has a and b
    act(() => {
      h.state.handlers.DELETE({ old: { id: 'a' } })
      h.state.handlers.INSERT({ new: row('c', 'them', '2026-11-29T10:02:00Z') })
    })
    await act(async () => { release(); await Promise.resolve() })
    await waitFor(() => expect(result.current.messages.map(m => m.id)).toEqual(['b', 'c']))
  })

  it('a slow initial fetch cannot undo a newer reconnect fetch', async () => {
    h.state.rows = [row('a', 'them', '2026-11-29T10:00:00Z')]
    const releaseInitial = hold() // initial fetch snapshots [a] and stalls
    const { result } = setup()
    await waitFor(() => expect(h.state.subscribeCb).not.toBeNull())
    // 'a' is deleted before the channel joins: no DELETE event ever arrives.
    h.state.rows = []
    h.state.gate = null // the reconnect fetch is not held
    act(() => h.state.subscribeCb?.('SUBSCRIBED'))
    await waitFor(() => expect(h.state.fromCalls).toBe(2))
    await act(async () => { await Promise.resolve() })
    await act(async () => { releaseInitial(); await Promise.resolve() })
    await new Promise(r => setTimeout(r, 20))
    expect(result.current.messages).toEqual([])
  })

  it('switching rooms while active clears the old room at once', async () => {
    h.state.rows = [row('a', 'them', '2026-11-29T10:00:00Z')]
    const { result, rerender } = setup()
    await waitFor(() => expect(result.current.messages.map(m => m.id)).toEqual(['a']))
    h.state.rows = [row('z', 'them', '2026-11-29T11:00:00Z', 'other room', 'd2')]
    const release = hold()
    rerender({ ...base, draftId: 'd2' })
    expect(result.current.messages).toEqual([])
    await act(async () => { release(); await Promise.resolve() })
    await waitFor(() => expect(result.current.messages.map(m => m.id)).toEqual(['z']))
    expect(h.state.channelTopics).toEqual([`chat:${DRAFT}`, 'chat:d2'])
  })

  it('switching account clears messages', async () => {
    h.state.rows = [row('a', 'them', '2026-11-29T10:00:00Z')]
    const { result, rerender } = setup()
    await waitFor(() => expect(result.current.messages).toHaveLength(1))
    hold()
    rerender({ ...base, userId: 'someone-else' })
    expect(result.current.messages).toEqual([])
  })
})

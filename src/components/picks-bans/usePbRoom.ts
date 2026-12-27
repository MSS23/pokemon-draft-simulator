'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { PB_TOKEN_HEADER } from '@/lib/picks-bans/catalog'
import { PB_ERROR_TEXT, type BestOf, type PbCommand, type PbError, type SeriesMode } from '@/lib/picks-bans/engine'
import type { RoomView } from '@/lib/picks-bans/rooms-server'

const POLL_MS = 2000
const tokenKey = (code: string) => `vgc-draft:seat:${code}`

const ROOM_ERROR_TEXT: Record<string, string> = {
  room_full: 'This room already has two players.',
  room_not_found: 'Room not found. Check the code.',
  room_expired: 'This room has expired. Start a new one.',
  rooms_unavailable: 'Online rooms are not available yet. Practice against the bot instead.',
  bad_token: 'This browser does not hold a seat in this room.',
  waiting_for_opponent: 'Waiting for your opponent to join.',
  stale_version: 'The room changed. Showing the latest state.',
  invalid_request: 'Check your name: 1 to 24 characters.',
  too_large: 'That request was too large.',
}

export const roomErrorText = (code: string | undefined): string =>
  (code && (ROOM_ERROR_TEXT[code] ?? PB_ERROR_TEXT[code as PbError])) || 'Something went wrong. Please try again.'

export function readSeatToken(code: string): string | null {
  try { return window.localStorage.getItem(tokenKey(code)) } catch { return null }
}

function saveSeatToken(code: string, token: string) {
  try { window.localStorage.setItem(tokenKey(code), token) } catch { /* the seat lasts this visit only */ }
}

interface ApiResult { status: number; body: Partial<RoomView> & { error?: string; token?: string; room?: RoomView } }

async function call(path: string, init: { method: 'GET' | 'POST'; body?: object; token?: string | null }): Promise<ApiResult> {
  try {
    const res = await fetch(path, {
      method: init.method,
      cache: 'no-store',
      headers: { ...(init.body && { 'Content-Type': 'application/json' }), ...(init.token && { [PB_TOKEN_HEADER]: init.token }) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    })
    return { status: res.status, body: await res.json().catch(() => ({})) }
  } catch {
    return { status: 0, body: { error: 'network' } }
  }
}

/** Seat-holding result of create or join; the token is stored for reconnects. */
function keepSeat(result: ApiResult): RoomView | null {
  const room = result.status < 300 ? (result.body as RoomView) : null
  if (room?.code && result.body.token) saveSeatToken(room.code, result.body.token)
  return room
}

export async function createRoom(input: { name: string; formatId: string; bestOf: BestOf; mode: SeriesMode }) {
  const result = await call('/api/pb/rooms/create', { method: 'POST', body: input })
  return { room: keepSeat(result), error: result.body.error }
}

export async function joinRoom(code: string, name: string) {
  const result = await call(`/api/pb/rooms/${code}/join`, { method: 'POST', body: { name }, token: readSeatToken(code) })
  return { room: keepSeat(result), error: result.body.error }
}

export type RoomStatus = 'loading' | 'ready' | 'unavailable' | 'not_found' | 'expired'

/** Polls a room every 2 s while the tab is visible and sends commands with the expected version. */
export function usePbRoom(code: string, initial: RoomView | null) {
  const [room, setRoom] = useState<RoomView | null>(initial)
  const [status, setStatus] = useState<RoomStatus>(initial ? 'ready' : 'loading')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const version = useRef(initial?.version ?? -1)

  const accept = useCallback((next: RoomView) => {
    if (next.version < version.current) return
    version.current = next.version
    setRoom(next)
    setStatus('ready')
  }, [])

  const refresh = useCallback(async () => {
    const result = await call(`/api/pb/rooms/${code}`, { method: 'GET', token: readSeatToken(code) })
    if (result.status === 200) return accept(result.body as RoomView)
    if (result.status === 404) setStatus('not_found')
    else if (result.status === 410) setStatus('expired')
    // A blip while playing keeps the last state; only a room that never loaded shows as unavailable.
    else if (result.status === 503 || result.status === 0) setStatus((s) => (s === 'ready' ? s : 'unavailable'))
  }, [code, accept])

  useEffect(() => {
    void refresh()
    const id = window.setInterval(() => { if (!document.hidden) void refresh() }, POLL_MS)
    const onVisible = () => { if (!document.hidden) void refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh])

  const join = useCallback(async (name: string) => {
    setBusy(true)
    const { room: joined, error: err } = await joinRoom(code, name)
    setBusy(false)
    if (joined) accept(joined)
    setError(joined ? null : roomErrorText(err))
  }, [code, accept])

  const send = useCallback(async (cmd: PbCommand) => {
    const action = cmd.type === 'reportWinner' ? { type: cmd.type, winner: cmd.winner }
      : cmd.type === 'nextGame' ? { type: cmd.type }
        : { type: cmd.type, pokemonId: cmd.pokemonId }
    setBusy(true)
    const result = await call(`/api/pb/rooms/${code}/action`, { method: 'POST', body: { version: version.current, action }, token: readSeatToken(code) })
    setBusy(false)
    if (result.status === 200) {
      accept(result.body as RoomView)
      setError(null)
      return
    }
    if (result.body.room) accept(result.body.room)
    setError(roomErrorText(result.body.error))
  }, [code, accept])

  return { room, status, busy, error, join, send }
}

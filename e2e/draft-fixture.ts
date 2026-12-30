import type { Page, WebSocketRoute } from '@playwright/test'

// One live draft answered in the browser for the gate's placeholder Supabase host: rows over REST and
// row changes over a fake Realtime socket. The viewer is a guest who coaches the second of four teams.
export const ROOM = 'GATE01'
const DRAFT_ID = '88888888-8888-4888-8888-888888888888'
const VIEWER = 'guest-gate'
const VIEWER_TEAM = 1
const AT = '2026-12-01T12:00:00Z'
const HOST = 'http://127.0.0.1:9'
const NAMES = ['Lagoon Lancers', 'Ember Knights of Vermilion', 'Moss Giants', 'Volt Riders']
const POOL = [['445', 'Garchomp'], ['700', 'Sylveon'], ['94', 'Gengar'], ['149', 'Dragonite'], ['248', 'Tyranitar'], ['59', 'Arcanine'], ['130', 'Gyarados'], ['143', 'Snorlax']]

/** Call after blockRemote: the route added last wins. */
export async function mockDraft(page: Page, { timeLimit = 60, turn = 1, secondsLeft = timeLimit }: { timeLimit?: number; turn?: number; secondsLeft?: number } = {}) {
  const startedAt = (left: number) => new Date(Date.now() - (timeLimit - left) * 1000).toISOString()
  const teams = NAMES.map((name, i) => ({
    id: `team-${i}`, draft_id: DRAFT_ID, name, owner_id: i === VIEWER_TEAM ? VIEWER : `owner-${i}`, budget_remaining: 200,
    draft_order: i + 1, timeout_penalty_pending: false, created_at: AT, updated_at: AT,
  }))
  const draft = {
    id: DRAFT_ID, name: 'Gate draft', room_code: ROOM.toLowerCase(), host_id: 'owner-0', format: 'snake', status: 'active', max_teams: 4,
    budget_per_team: 200, current_turn: turn, current_round: 1, turn_started_at: startedAt(secondsLeft), is_public: true, allow_undos: true,
    custom_format_id: null, deleted_at: null, created_at: AT, updated_at: AT,
    settings: { timeLimit, pokemonPerTeam: 6, maxPokemonPerTeam: 6, scoringSystem: 'budget', draftType: 'points', formatId: 'vgc-reg-md', timeoutAction: 'autopick' },
  }
  const participants = teams.map((team, i) => ({
    id: `participant-${i}`, draft_id: DRAFT_ID, user_id: team.owner_id, team_id: team.id, display_name: `Coach ${i + 1}`,
    is_host: i === 0, is_admin: false, auto_draft: false, last_seen: AT, created_at: AT,
  }))
  const picks: Record<string, unknown>[] = []

  let live: WebSocketRoute[] = []
  let refuse = false
  /** Team on the clock: snake order over four teams. */
  const onClock = () => {
    const i = (draft.current_turn - 1) % 4
    return Math.floor((draft.current_turn - 1) / 4) % 2 ? 3 - i : i
  }
  const changed = () => {
    draft.updated_at = new Date().toISOString()
    for (const ws of live) {
      ws.send(JSON.stringify([null, null, `realtime:draft:${DRAFT_ID}`, 'postgres_changes', {
        ids: [1], data: { schema: 'public', table: 'drafts', type: 'UPDATE', commit_timestamp: draft.updated_at, columns: [], record: draft, old_record: { id: DRAFT_ID }, errors: null },
      }]))
    }
  }
  const pick = (pokemon = POOL.find(([id]) => !picks.some((p) => p.pokemon_id === id))!) => {
    const team = onClock()
    const row = {
      id: `pick-${picks.length + 1}`, draft_id: DRAFT_ID, team_id: `team-${team}`, pokemon_id: pokemon[0], pokemon_name: pokemon[1], cost: 10, tier_name: null,
      round: Math.floor((draft.current_turn - 1) / 4) + 1, pick_order: draft.current_turn, created_at: new Date().toISOString(),
    }
    picks.push(row)
    teams[team].budget_remaining -= 10
    draft.current_turn += 1
    draft.turn_started_at = startedAt(timeLimit)
    return row
  }

  await page.addInitScript((userId) => {
    localStorage.setItem('tour:completed', '1')
    localStorage.setItem('draft-tour-completed', '1')
    localStorage.setItem('pokemon-draft-user-session', JSON.stringify({ userId, displayName: 'Gate', createdAt: '', lastActivity: '', isAuthenticated: false }))
  }, VIEWER)

  await page.route(`${HOST}/rest/v1/**`, (route) => {
    const request = route.request()
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    const name = new URL(request.url()).pathname.split('/').pop()!
    if (name === 'make_draft_pick') {
      const body = request.postDataJSON() as { p_pokemon_id: string; p_pokemon_name: string }
      const row = pick([body.p_pokemon_id, body.p_pokemon_name])
      changed()
      return route.fulfill({ headers, json: { success: true, pickId: row.id, newBudget: teams[VIEWER_TEAM].budget_remaining, nextTurn: draft.current_turn, isComplete: false } })
    }
    if (!['GET', 'HEAD'].includes(request.method())) return route.abort()
    const rows: Record<string, unknown>[] = name === 'drafts' ? [{ ...draft, teams, participants, picks, auctions: [] }] : ({ teams, participants, picks } as Record<string, Record<string, unknown>[]>)[name] ?? []
    const single = request.headers().accept?.includes('vnd.pgrst.object')
    return route.fulfill({ headers, json: single ? rows[0] ?? null : rows })
  })

  // Phoenix protocol 2.0.0: [join_ref, ref, topic, event, payload].
  await page.routeWebSocket(/^ws:\/\/127\.0\.0\.1:9\/realtime\//, (ws) => {
    if (refuse) return void ws.close()
    live.push(ws)
    ws.onClose(() => { live = live.filter((s) => s !== ws) })
    ws.onMessage((data) => {
      if (typeof data !== 'string') return
      const [joinRef, ref, topic, event, payload] = JSON.parse(data)
      const send = (name: string, body: unknown, to: string | null = null) => ws.send(JSON.stringify([joinRef, to, topic, name, body]))
      const changes = (payload?.config?.postgres_changes ?? []) as object[]
      send('phx_reply', { status: 'ok', response: event === 'phx_join' ? { postgres_changes: changes.map((c, i) => ({ ...c, id: i + 1 })) } : {} }, ref)
      if (event === 'phx_join' && topic === `realtime:draft:${DRAFT_ID}`) {
        send('presence_state', Object.fromEntries(participants.slice(0, 3).map((p, i) => [p.user_id, { metas: [{ phx_ref: String(i), user_id: p.user_id, online_at: 1 }] }])))
      }
    })
  })

  return {
    /** The team on the clock picks (or the server does it for them), and every client hears of it. */
    advance: () => { pick(); changed() },
    /** The live channel goes down and stays down until restore(). */
    drop: async () => {
      refuse = true
      const open = live
      live = []
      await Promise.all(open.map((ws) => ws.close()))
    },
    restore: () => { refuse = false },
    draft,
  }
}

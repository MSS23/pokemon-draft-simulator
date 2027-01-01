// Part 2: real signed-in players on real Postgres, PostgREST and Realtime. All rooms here are private.
//   node play.mjs [--build=old|new] [--only=snake,auction,queue]     (the league season runs on the snake draft's rosters)
import { check, note, sql, one, rows, service, players, signedClient, anonClient, refused, settle, sleep, until, finish, backdate, pct } from './lib.mjs'

const opt = name => process.argv.find(a => a.startsWith(`--${name}=`))?.split('=')[1]
const build = opt('build') ?? 'new', only = opt('only')?.split(',')
const run = Math.random().toString(36).slice(2, 7)
const ids = (n, p) => Array.from({ length: n }, (_, i) => `pl_${run}_${p}${i + 1}`)
const applied = (await rows(`SELECT name FROM _migrations`)).map(r => r.name.slice(0, 3))
const has = n => applied.includes(String(n).padStart(3, '0'))
const level = applied.sort().at(-1)
note(`app: ${build === 'old' ? 'origin/main (production)' : 'this checkout'}, database at ${level}`)
const privateDrafts = new Set()

// ---- Outsiders who listen to everything ---------------------------------------------------------
const TABLES = (await sql(`SELECT string_agg(tablename, ',') FROM pg_publication_tables WHERE pubname = 'supabase_realtime'`)).split(',')
  // Nobody in the app listens to price lists, and 254 rows per new room to every outsider would only measure this script. access.mjs reads them.
  .filter(t => t !== 'pokemon_tiers')
const leaks = []
async function outsider(name, db) {
  await db.realtime.setAuth()
  let ch = db.channel(`outsider-${run}-${name}`)
  for (const table of TABLES) ch = ch.on('postgres_changes', { event: '*', schema: 'public', table }, p => leaks.push({ name, table, type: p.eventType, row: p.new, old: p.old }))
  const state = await new Promise(r => { ch.subscribe(s => r(s)); setTimeout(() => r('TIMEOUT'), 10000) })
  await sleep(1500) // postgres_changes start a moment after SUBSCRIBED
  return state
}

// ---- A browser with the draft room open ---------------------------------------------------------
/** Refetches on every event like useDraftRealtime; `view` is the last state it loaded, never a forced final read. */
async function openRoom(p, draft, code) {
  const room = { view: null, events: [], status: '', fetches: 0 }
  let busy = false, again = false
  const refresh = async () => {
    if (busy) { again = true; return }
    busy = true; room.busy = Date.now() % 100000
    do {
      again = false; room.fetches++; const f0 = new Date().toISOString().slice(17, 23)
      p.app.draft.DraftService.invalidateDraftStateCache(code)
      try { const s = await p.app.draft.DraftService.getDraftState(code.toLowerCase()); (room.log ??= []).push(`${f0}-${new Date().toISOString().slice(17, 23)}:${s?.draft.current_turn}/${s?.picks.length}`); if (s) room.view = s; else room.nulls = (room.nulls ?? 0) + 1 } catch (e) { room.error = e.message } // the page does not retry either
      await sleep(150)
    } while (again)
    busy = false; room.busy = false
  }
  const live = new p.app.live.DraftRealtimeManager(draft, p.id, {
    onDraftEvent: e => { room.events.push(e); room.last = `${e.table} ${new Date().toISOString().slice(17, 23)}`; void refresh() }, onConnectionChange: s => { room.status = s.status }, onResync: () => void refresh(),
  })
  // Realtime answers SUBSCRIBED first and starts sending row changes when this second message comes.
  const open = p.db.channel.bind(p.db), t0 = Date.now()
  p.db.channel = (...a) => open(...a).on('system', {}, m => { if (m.extension === 'postgres_changes' && m.status === 'ok') room.armed ??= Date.now() - t0; else room.system = m.message })
  await live.subscribe()
  p.db.channel = open
  await until(() => room.status === 'connected', 10000)
  await refresh()
  room.close = () => live.cleanup?.() ?? live.unsubscribe?.()
  p.room = room
  return room
}
const dbState = async draft => ({
  draft: await one(`SELECT status, current_turn, format FROM drafts WHERE id = '${draft}'`),
  teams: await rows(`SELECT id, owner_id, budget_remaining b, draft_order o FROM teams WHERE draft_id = '${draft}' ORDER BY draft_order`),
  picks: await rows(`SELECT id, team_id t, pokemon_id p, cost c, pick_order o FROM picks WHERE draft_id = '${draft}' ORDER BY pick_order`),
})
/** What must hold after every step. Returns the problems. */
function invariants(s, budget, max) {
  const bad = []
  if (new Set(s.picks.map(p => p.p)).size !== s.picks.length) bad.push('a Pokemon has two owners')
  if (new Set(s.picks.map(p => p.o)).size !== s.picks.length) bad.push('two picks share a pick_order')
  for (const t of s.teams) {
    const mine = s.picks.filter(p => p.t === t.id), spent = mine.reduce((a, p) => a + p.c, 0)
    if (t.b + spent !== budget) bad.push(`${t.owner_id}: ${t.b} left + ${spent} spent is not ${budget}`)
    if (t.b < 0) bad.push('negative budget')
    if (mine.length > max) bad.push('roster over the limit')
  }
  return bad
}
async function sameView(name, ps, draft) {
  const s = await dbState(draft)
  const want = JSON.stringify([s.draft.status, s.draft.current_turn, s.picks.map(p => p.id).sort(), s.teams.map(t => t.b)])
  const got = p => { const v = p.room.view; return v && JSON.stringify([v.draft.status, v.draft.current_turn, v.picks.map(x => x.id).sort(), [...v.teams].sort((a, b) => a.draft_order - b.draft_order).map(t => t.budget_remaining)]) }
  await until(() => ps.every(p => got(p) === want), 6000)
  const wrong = ps.filter(p => got(p) !== want)
  note(`${name}: row changes start ${ps.map(p => p.room.armed).join(', ')} ms after joining${ps.some(p => p.room.system) ? `; ${ps.map(p => p.room.system).filter(Boolean)[0]}` : ''}`)
  check(`${name}: every client shows what the database holds`, !wrong.length, wrong.length ? `${wrong.length} differ, e.g. ${got(wrong[0])?.slice(0, 90)}, last events ${wrong[0].room.events.slice(-4).map(e => `${e.table} ${e.eventType ?? e.type} ${new Date(e.timestamp).toISOString().slice(17, 23)}`)}, now ${new Date().toISOString().slice(17, 23)}, ${wrong[0].room.status}, ${wrong[0].room.fetches} fetches, ${wrong[0].room.error ?? 'no error'}, busy ${wrong[0].room.busy}` : `${ps.length} clients, ${ps.reduce((a, p) => a + p.room.events.length, 0)} events`)
}
async function makeRoom(ps, settings, name) {
  const [host, ...others] = ps
  const room = await host.api('/api/draft/create', { name: `${name} ${run}`, hostName: host.id, teamName: `${name} 1`, isPublic: false,
    settings: { maxTeams: ps.length, draftType: 'points', timeLimit: 60, pokemonPerTeam: 6, budgetPerTeam: 300, formatId: 'vgc-reg-md', ...settings } })
  room.draftUuid ??= (await one(`SELECT id FROM drafts WHERE room_code = '${room.roomCode.toLowerCase()}' OR room_code = '${room.roomCode.toUpperCase()}'`)).id // production does not send it
  privateDrafts.add(room.draftUuid)
  const joins = await settle(others.map((p, i) => p.api('/api/draft/join', { roomCode: room.roomCode, teamName: `${name} ${i + 2}`, displayName: p.id, asSpectator: false })))
  check(`${name}: ${others.length} players join at once`, joins.every(j => j.ok), joins.find(j => !j.ok)?.error ?? '')
  const s = await dbState(room.draftUuid)
  if (new Set(s.teams.map(t => t.o)).size !== ps.length) check(`${name}: every seat is different`, false)
  const code = room.draftId, id = room.draftUuid
  const pool = await rows(`SELECT pokemon_id id, pokemon_name name, cost FROM pokemon_tiers WHERE draft_id = '${id}' AND is_legal IS NOT FALSE ORDER BY cost DESC, pokemon_id`)
  return { code, id, pool }
}

async function snake() {
  const ps = await players(ids(8, 's'), build), by = Object.fromEntries(ps.map(p => [p.id, p])), host = ps[0]
  const { code, id, pool } = await makeRoom(ps, {}, 'snake')
  await Promise.all(ps.map(p => openRoom(p, id, code)))
  check('snake: 8 Realtime connections to the private room', ps.every(p => p.room.status === 'connected'), ps.map(p => p.room.status).join())
  check('snake: only the host can start', !!await refused(ps[1].app.life.startDraft(code)))
  const starts = await settle([1, 2, 3].map(() => host.app.life.startDraft(code)))
  check('snake: a triple start starts once', starts.some(r => r.ok) && (await dbState(id)).draft.status === 'active', starts.map(r => r.ok ? 'ok' : r.error).join(' / '))

  const now = async () => { const s = await dbState(id); s.turn = s.draft.current_turn; s.team = s.teams.find(t => t.id === s.onClock); return s }
  const clock = async s => (await one(`SELECT public.get_current_team_id('${id}', ${s.draft.current_turn}, ${s.teams.length}) t`)).t
  const choose = (s, team, skip = 0) => {
    const mine = s.picks.filter(p => p.t === team.id).length, cap = Math.floor(team.b / (6 - mine)), taken = new Set(s.picks.map(p => p.p))
    return pool.filter(m => m.cost <= cap && !taken.has(m.id))[skip]
  }
  /** Waits until this coach's own screen shows the turn, as a click needs. */
  const sees = async (p, turn) => {
    const n = (await one(`SELECT count(*)::int n FROM picks WHERE draft_id = '${id}'`)).n, v = () => p.room.view
    return until(() => v()?.draft.current_turn === turn && v().draft.status === 'active' && v().picks.length === n, 5000, 10)
  }
  const pick = (p, m) => p.app.picks.makePick(code, p.id, m.id, m.name, m.cost)
  const problems = [], stat = { double: 0, late: 0, taken: 0, race: 0, tick: 0 }, latency = [], shown = []
  const expectTeam = (turn, n) => { const r = Math.floor((turn - 1) / n), i = (turn - 1) % n; return r % 2 ? n - i : i + 1 }
  for (let guard = 0; guard < 70; guard++) {
    const s = await now()
    if (s.draft.status !== 'active') break
    const team = s.teams.find(t => t.id === undefined) ?? s.teams.find(t => t.o === expectTeam(s.turn, 8)), onClock = await clock(s)
    if (team.id !== onClock) problems.push(`turn ${s.turn}: server says another team is on the clock`)
    const p = by[team.owner_id], next = ps.find(x => x !== p), m = choose(s, team)
    // A coach can only click once their own screen shows the turn.
    const t0 = performance.now()
    if (!await sees(p, s.turn)) problems.push(`turn ${s.turn}: ${p.id}'s screen still shows turn ${p.room.view?.draft.current_turn}, last event ${p.room.last}, now ${new Date().toISOString().slice(17, 23)}, ${p.room.status} ${p.room.error ?? ''} ${p.room.nulls ?? 0} empty answers, fetched ${p.room.log?.slice(-5).join(' ')}, events ${p.room.events.slice(-6).map(e => `${e.table} ${new Date(e.timestamp).toISOString().slice(17, 23)}`).join(' ')}, armed after ${p.room.armed} ms ${p.room.system ?? ''}`)
    shown.push(performance.now() - t0)
    const calls = [], send = work => calls.push(settle([work]).then(r => r[0]))
    if (s.turn === 3) { // time runs out: everyone ticks
      await backdate(id)
      const ticks = await settle(ps.map(x => x.app.tick.processDraftTick(id)))
      stat.tick = ticks.filter(t => t.ok && t.value.action === 'auto_picked').length
      if (stat.tick !== 1) problems.push(`tick: ${stat.tick} automatic picks, ${ticks.map(t => t.error ?? t.value.action)}`)
    } else if (s.turn === 5) { // the clock runs out while the coach clicks
      await backdate(id)
      const r = await settle([pick(p, m), ...ps.slice(0, 4).map(x => x.app.tick.processDraftTick(id))])
      const a = await now(); if (a.picks.length !== s.picks.length + 1) problems.push(`click against tick: ${a.picks.length - s.picks.length} picks`)
      note(`click against tick on turn 5: coach ${r[0].ok ? 'won' : `lost (${r[0].error})`}`)
    } else if (s.turn === 7) { // pause, try everything, resume
      const t0 = await one(`SELECT extract(epoch FROM now() - turn_started_at)::float e FROM drafts WHERE id = '${id}'`)
      check('snake: a player cannot pause', !!await refused(ps[2].app.life.pauseDraft(code)))
      await host.app.life.pauseDraft(code)
      check('snake: no pick while paused', /not active/i.test(await refused(pick(p, m)) ?? ''))
      await sleep(2500)
      const during = await p.app.tick.processDraftTick(id)
      check('snake: no tick while paused', during.action === 'not_active', during.action)
      await host.app.life.unpauseDraft(code)
      const t1 = await one(`SELECT extract(epoch FROM now() - turn_started_at)::float e, status FROM drafts WHERE id = '${id}'`)
      check('snake: resume keeps the time that was left', t1.status === 'active' && t1.e - t0.e < 2, `${t0.e.toFixed(1)} s used before, ${t1.e.toFixed(1)} s after a 2.5 s pause`)
      await sees(p, s.turn); await pick(p, m)
    } else if (s.turn === 12) { // undo by a player is refused, by the host works, twice at once undoes at most two
      check('snake: a player cannot undo', !!await refused(ps[3].app.picks.undoLastPick(code, ps[3].id)))
      const last = s.picks.at(-1), owner = s.teams.find(t => t.id === last.t)
      // The coach's screen at turn 11 looks the same before this pick and after the undo, so it must have shown turn 12.
      await sees(by[owner.owner_id], s.turn); await sees(host, s.turn); await host.app.picks.undoLastPick(code, host.id)
      const a = await now(), o = a.teams.find(t => t.id === last.t)
      check('snake: undo removes the pick, refunds it and goes back a turn', !a.picks.some(x => x.id === last.id) && o.b === owner.b + last.c && a.turn === 11, `turn ${s.turn} -> ${a.turn}, budget ${owner.b} -> ${o.b}`)
      const back = a.teams.find(t => t.id === last.t); await sees(by[back.owner_id], 11); await pick(by[back.owner_id], pool.find(x => x.id === last.p))
      await sees(p, 12); const b = await now(); const t12 = b.teams.find(t => t.id === team.id); await pick(p, choose(b, t12))
    } else if (s.turn === 14) {
      check('snake: a player cannot skip', !!await refused(ps[4] === host ? null : ps[4].app.picks.advanceTurn(code)))
      await host.app.picks.advanceTurn(code)
      const a = await now(); check('snake: host skip moves one turn and makes no pick', a.turn === 15 && a.picks.length === s.picks.length, `turn ${s.turn} -> ${a.turn}`)
    } else if (!m) { problems.push(`no affordable pick for ${p.id}`); break } else {
      if (s.turn % 6 === 0) { const r = await refused(pick(p, pool.find(x => x.id === s.picks[0].p))); stat.taken++; if (!/already been drafted/.test(r ?? '')) problems.push(`taken Pokemon: ${r}`) }
      const t = performance.now()
      send(pick(p, m).then(r => { latency.push(performance.now() - t); return r }))
      if (s.turn % 3 === 0) { send(pick(p, m)); stat.double++ }                 // double click
      if (s.turn % 4 === 0) { send(pick(next, choose(s, s.teams.find(t => t.owner_id === next.id), 1))); stat.late++ } // out of turn
      if (s.turn % 5 === 0) { send(pick(ps[(ps.indexOf(p) + 1) % 8], m)); stat.race++ } // the same Pokemon at the same moment
      const r = await Promise.all(calls), a = await now(), made = a.picks.length - s.picks.length
      // Either click of a double click may win, and the next coach's click may arrive just after the turn moved to them.
      if (made < 1 || made !== r.filter(x => x.ok).length) problems.push(`turn ${s.turn}: ${made} picks from ${r.filter(x => x.ok).length} accepted calls: ${r.filter(x => !x.ok).map(x => x.error)}`)
      if (s.turn < 48 && a.turn !== s.turn + made) problems.push(`turn ${s.turn} -> ${a.turn} with ${made} picks`)
    }
    problems.push(...invariants(await dbState(id), 300, 6).map(x => `turn ${s.turn}: ${x}`))
  }
  const end = await dbState(id)
  check('snake: 48 picks and completed', end.draft.status === 'completed' && end.picks.length === 48, `${end.draft.status}, ${end.picks.length} picks, turn ${end.draft.current_turn}`)
  check('snake: turns, budgets and ownership hold after every action', !problems.length, problems.slice(0, 5).join('; ') || JSON.stringify(stat))
  check('snake: a tick on an expired turn picks exactly once', stat.tick === 1)
  latency.sort((a, b) => a - b); note(`pick latency with 8 clients: p50 ${Math.round(latency[latency.length >> 1])} ms, max ${Math.round(latency.at(-1))} ms; the next coach's screen shows the turn after p50 ${pct(shown, 0.5)} ms, max ${Math.round(Math.max(...shown))} ms`)
  await sameView('snake', ps, id)
  ps.forEach(p => p.room.close())
  return { ps, by, id, code, pool }
}

async function auction() {
  const ps = await players(ids(4, 'a'), build), by = Object.fromEntries(ps.map(p => [p.id, p])), host = ps[0]
  const { code, id, pool } = await makeRoom(ps, { draftType: 'auction', pokemonPerTeam: 3, budgetPerTeam: 100, timeLimit: 30 }, 'auction')
  await Promise.all(ps.map(p => openRoom(p, id, code)))
  await host.app.life.startDraft(code)
  const lot = () => one(`SELECT id, pokemon_id p, current_bid bid, current_bidder who, status, auction_end, nominated_by n, extract(epoch FROM auction_end - now())::float AS left FROM auctions WHERE draft_id = '${id}' ORDER BY created_at DESC LIMIT 1`)
  const paused = async a => has(67) ? (await one(`SELECT paused_at x FROM auctions WHERE id = '${a}'`)).x : null
  const endIn = (a, seconds) => sql(`UPDATE auctions SET auction_end = now() + interval '${seconds} seconds' WHERE id = '${a}'`)
  const problems = []; let lots = 0, races = 0
  for (; lots < 20; lots++) {
    const s = await dbState(id)
    if (s.draft.status !== 'active') break
    await until(() => ps.every(p => p.room.view?.draft.current_turn === s.draft.current_turn && p.room.view.draft.status === 'active'), 5000, 10)
    const taken = new Set(s.picks.map(p => p.p)), m = pool.filter(x => !taken.has(x.id)).at(-1)
    const can = await Promise.all(ps.map(p => p.app.auctions.validateUserCanNominate(code, p.id)))
    const nominator = ps[can.findIndex(c => c.canNominate)]
    if (!nominator) { problems.push(`lot ${lots}: nobody may nominate (${can.map(c => c.reason)})`); break }
    if (can.filter(c => c.canNominate).length !== 1) problems.push('two nominators')
    const noms = await settle([1, 2].map(() => nominator.app.auctions.nominatePokemon(code, nominator.id, m.id, m.name, m.cost, 30)))
    if (noms.filter(n => n.ok).length !== 1) { problems.push(`lot ${lots}: double nomination: ${noms.map(n => n.error ?? 'ok')}`); if (!noms.some(n => n.ok)) break }
    let a = await lot()
    const bid = (p, n) => p.app.auctions.placeBid(code, p.id, a.id, n)
    const open = s.teams.filter(t => s.picks.filter(p => p.t === t.id).length < 3)

    if (lots === 1) { // pause in the middle of a lot
      await settle(open.map(t => bid(by[t.owner_id], a.bid + 1)))
      a = await lot()
      const before = a.left
      await host.app.life.pauseDraft(code)
      const frozen = await paused(a.id)
      const while1 = await settle(ps.map((p, i) => bid(p, a.bid + 1 + i)))
      if (has(67)) {
        check('auction: pause freezes the lot and refuses bids', !!frozen && while1.every(r => !r.ok), while1.find(r => !r.ok)?.error)
        await until(() => ps.every(p => p.room.events.some(e => e.table === 'auctions' && e.data?.paused_at)), 4000)
        check('auction: every client receives the pause of the lot and of the draft', ps.every(p => p.room.events.some(e => e.table === 'auctions' && e.data?.paused_at) && p.room.events.some(e => e.table === 'drafts' && e.data?.status === 'paused')))
      } else note(`without 067 a pause leaves the lot running: ${while1.filter(r => r.ok).length} bids went through while paused`)
      await sleep(3000)
      await settle(ps.map(p => p.app.auctions.resolveAuction(code, a.id)))
      if (has(67)) check('auction: nobody can resolve a paused lot', (await lot()).status === 'active')
      const mark = Date.now()
      await host.app.life.unpauseDraft(code)
      const after = await lot()
      if (has(67)) {
        check('auction: resume gives back the time that was left', Math.abs(after.left - before) < 1.5 && !await paused(a.id), `${before.toFixed(1)} s before, ${after.left.toFixed(1)} s after`)
        const moved = e => e.table === 'auctions' && e.timestamp >= mark - 50 && e.data?.paused_at === null && Date.parse(e.data.auction_end) === Date.parse(after.auction_end)
        await until(() => ps.every(p => p.room.events.some(moved)), 4000)
        check('auction: every client receives the new end time', ps.every(p => p.room.events.some(moved)))
        if (ps[0].app.pause) {
          const row = ps[0].room.events.filter(moved)[0]?.data
          check('auction: lotPause() reads running after the resume, whichever event came first', !!row && !ps[0].app.pause.lotPause(row, true, frozen).paused && !ps[0].app.pause.lotPause(row, false).paused)
        }
      }
    }
    // Everybody bids in the last second, two with the same amount, and someone resolves early.
    await endIn(a.id, 1.2)
    const early = await settle([ps[3].app.auctions.resolveAuction(code, a.id)])
    if (!early[0].ok) problems.push(early[0].error)
    const a1 = await lot(); if (a1.status !== 'active' && a1.left > 0) problems.push('resolved before its end')
    await sleep(650)
    const base = (await lot()).bid, offers = []
    const fire = open.flatMap((t, i) => [[t, base + 1], [t, base + 2 + i], [t, base + 2]])
    const r = await Promise.all(fire.map(async ([t, n], i) => { await sleep(i * 45); const [x] = await settle([bid(by[t.owner_id], n)]); if (x.ok) offers.push({ team: t.id, n }); return x }))
    races += r.length
    const late = (await lot()).left
    if (late > 0) await sleep(late * 1000 + 60)
    const gone = await refused(bid(by[open[0].owner_id], 99))
    if (!gone) problems.push('a bid after the end went through')
    await settle([...ps, ...ps, ...ps].map(p => p.app.auctions.resolveAuction(code, a.id)))
    const done = await one(`SELECT status, current_bid bid, current_bidder who FROM auctions WHERE id = '${a.id}'`), sold = (await dbState(id)).picks.filter(p => p.p === m.id)
    const top = await one(`SELECT team_id t, bid_amount n FROM bid_history WHERE auction_id = '${a.id}' ORDER BY bid_amount DESC, created_at LIMIT 1`)
    const best = Math.max(base, ...offers.map(o => o.n))
    if (done.status !== 'completed' || sold.length !== 1) problems.push(`lot ${lots}: ${done.status}, sold ${sold.length} times`)
    else if (sold[0].c !== done.bid || sold[0].t !== done.who || done.bid !== best || (top && (top.n !== done.bid || top.t !== done.who))) problems.push(`lot ${lots}: sold to ${sold[0].t} for ${sold[0].c}, top bid ${best}`)
    if (new Set(offers.map(o => o.n)).size !== offers.length) problems.push(`lot ${lots}: two bids of the same amount were accepted`)
    problems.push(...invariants(await dbState(id), 100, 3).map(x => `lot ${lots}: ${x}`))
  }
  const end = await dbState(id)
  check('auction: 12 lots, every roster full, completed', end.draft.status === 'completed' && end.picks.length === 12, `${end.draft.status}, ${end.picks.length} picks, ${races} bids in the last second`)
  check('auction: winners, prices, budgets and turns hold after every lot', !problems.length, problems.slice(0, 5).join('; '))
  await sameView('auction', ps, id)
  ps.forEach(p => p.room.close())
}

/** Auto-draft from a private queue, on a team with two owners. */
async function queue() {
  const ps = await players(ids(3, 'q'), build), [a, b, mate] = ps, host = a
  const { code, id, pool } = await makeRoom([a, b], { timeLimit: 300 }, 'queue')
  const stranger = signedClient(`pl_${run}_x`)
  await sql(`INSERT INTO participants (draft_id, user_id, display_name, team_id) SELECT '${id}', '${mate.id}', 'Mate', id FROM teams WHERE draft_id = '${id}' AND owner_id = '${b.id}'`)
  await Promise.all(ps.map(p => openRoom(p, id, code)))
  await host.app.life.startDraft(code)
  const on = async () => { const s = await dbState(id); return [a, b].find(p => p.id === s.teams.find(t => t.o === ((Math.floor((s.draft.current_turn - 1) / 2) % 2) ? 2 - (s.draft.current_turn - 1) % 2 : 1 + (s.draft.current_turn - 1) % 2)).owner_id) }
  if (await on() === b) await b.app.picks.makePick(code, b.id, pool[30].id, pool[30].name, pool[30].cost)
  const me = (await one(`SELECT id FROM participants WHERE draft_id = '${id}' AND user_id = '${b.id}'`)).id
  const want = pool[12]
  await b.app.wish.WishlistService.addToWishlist(id, me, { id: want.id, name: want.name, cost: want.cost })
  const outside = []
  const all = [a, mate].map(p => { const got = []; p.db.channel(`any-${p.id}`).on('postgres_changes', { event: '*', schema: 'public', table: 'participants' }, e => got.push(e)).on('postgres_changes', { event: '*', schema: 'public', table: has(69) ? 'auto_draft_opt_ins' : 'participants' }, e => got.push(e)).subscribe(); return got })
  await sleep(2000)
  const marks = ps.map(p => p.room.events.length); all.forEach(g => { g.length = 0 })
  check('queue: a coach turns on auto-draft', await b.app.auto.setAutoDraft(id, true))
  const blind = build === 'old' && has(69) // production's code reads participants.auto_draft, which 069 no longer fills
  const back = await b.app.auto.getAutoDraft(id, b.id); if (blind) note(`origin/main after 069: auto-draft is saved but reads back as ${back}`); else check('queue: the coach reads it back', back)
  await sleep(1500)
  if (has(69)) {
    for (const [who, db] of [['a teammate', mate.db], ['an opponent', a.db], ['a stranger', stranger], ['a guest', anonClient()]]) {
      const { data } = await db.from('auto_draft_opt_ins').select('*').eq('draft_id', id)
      const { data: flag } = await db.from('participants').select('auto_draft').eq('draft_id', id).eq('auto_draft', true)
      outside.push(...(data ?? []), ...(flag ?? [])); check(`queue: ${who} cannot see it`, !data?.length && !flag?.length)
    }
    const news = [...all.flat().map(e => JSON.stringify([e.table, e.eventType, e.new])), ...[a, mate].flatMap((p, i) => p.room.events.slice(marks[i ? 2 : 0]).filter(e => e.table === 'participants').map(e => JSON.stringify([e.type, e.data])))]
    check('queue: no Realtime event tells the room', !news.length, news.join())
  } else note(`before 069 the room can read auto_draft; ${all.flat().length} events sent`)
  for (let i = 0; i < 2 && await on() === a; i++) { await a.app.draft.DraftService.invalidateDraftStateCache(); await a.app.picks.makePick(code, a.id, pool[40 + i].id, pool[40 + i].name, pool[40 + i].cost) }
  const before = await dbState(id)
  const ticks = await settle([a, b, mate].map(p => p.app.tick.processDraftTick(id))), s = await dbState(id)
  if (blind) note(`origin/main after 069: its tick ignores auto-draft (${ticks.map(t => t.error ?? t.value.action)})`)
  else check('queue: three ticks at once make the queued pick once, before the time is up', s.picks.length === before.picks.length + 1 && s.picks.at(-1).p === want.id, ticks.map(t => t.error ?? t.value.action).join())
  await b.app.auto.setAutoDraft(id, false)
  check('queue: turning it off works', !await b.app.auto.getAutoDraft(id, b.id))
  const q = await mate.db.from('wishlist_items').select('id').eq('draft_id', id)
  note(`a teammate sees ${q.data?.length ?? 0} queue rows of the other owner`)
  await sameView('queue', ps, id)
  ps.forEach(p => p.room.close())
}

async function season({ ps, by, id, code, pool }) {
  const host = ps[0], L = p => p.app.leagues.LeagueService, T = p => p.app.trades.TradeService, W = p => p.app.waivers.WaiverService
  check('league: a player cannot create it', !!await refused(L(ps[1]).createLeagueFromDraft(id, { splitIntoConferences: false, leagueName: 'X', totalWeeks: 5, matchFormat: 'best_of_3' })))
  const made = await L(host).createLeagueFromDraft(id, { splitIntoConferences: false, leagueName: `Season ${run}`, totalWeeks: 5, matchFormat: 'best_of_3' })
  const lg = made.leagues[0].id
  const teams = await rows(`SELECT t.id, t.owner_id o FROM teams t WHERE draft_id = '${id}'`), owner = t => by[teams.find(x => x.id === t).o]
  const teamOf = p => teams.find(t => t.o === p.id).id
  const settings = s => L(host).updateLeagueSettings(lg, s)
  await settings({ enableTrades: true, enableWaivers: true, allowInSeasonWaivers: true, weeklyTradeDeadline: false, maxWaiverClaimsPerSeason: 20, freeAgentPicksAllowed: 20 })
  const week = await rows(`SELECT id, home_team_id h, away_team_id a FROM matches WHERE league_id = '${lg}' ORDER BY week_number, match_number`)
  check('league: a schedule for 8 teams over 5 weeks', week.length === 20, `${week.length} matches`)
  const match = m => one(`SELECT status, home_score hs, away_score s, winner_team_id w, notes::jsonb->>'confirmationStatus' c FROM matches WHERE id = '${m.id}'`)
  const send = (p, m, side, r) => L(p).submitMatchResult(m.id, side === 'h' ? m.h : m.a, r)
  const win = m => ({ homeScore: 8, awayScore: 5, winnerTeamId: m.h, series: [2, 0] })

  const m1 = week[0]
  check('league: a coach of another match cannot submit', !!await refused(send(ps.find(p => ![m1.h, m1.a].includes(teamOf(p)) && p !== host), m1, 'h', win(m1))))
  const both = await settle([send(owner(m1.h), m1, 'h', win(m1)), send(owner(m1.a), m1, 'a', win(m1))])
  const r1 = await match(m1)
  check('league: both coaches send the same result at once: confirmed', both.every(x => x.ok) && r1.status === 'completed' && r1.w === m1.h && r1.hs === 8, both.map(x => x.error ?? x.value.status).join())
  const m2 = week[1]
  await send(owner(m2.h), m2, 'h', win(m2)); const d = await send(owner(m2.a), m2, 'a', { homeScore: 5, awayScore: 8, winnerTeamId: m2.a, series: [0, 2] })
  check('league: different winners: disputed', d.status === 'disputed' && (await match(m2)).status !== 'completed')
  check('league: a player cannot approve', !!await refused(L(owner(m2.a) === host ? owner(m2.h) : owner(m2.a)).approveMatchResult(m2.id, 'away')))
  await L(host).approveMatchResult(m2.id, 'away')
  const r2 = await match(m2); check('league: the commissioner approves one side', r2.status === 'completed' && r2.w === m2.a)
  const m3 = week[2]
  await send(owner(m3.h), m3, 'h', win(m3)); const v = await send(owner(m3.a), m3, 'a', { ...win(m3), series: [2, 1] })
  if (has(69) && (build === 'new' || v.status === 'disputed')) { // an old version that sends the series is disputed too
    check('league: 2-0 against 2-1 with equal KOs is disputed', v.status === 'disputed')
    const w = await send(owner(m3.a), m3, 'a', win(m3)); check('league: correcting the series confirms it', w.status === 'confirmed', w.status)
  } else note(`2-0 against 2-1: ${v.status}`)
  const table = async () => rows(`SELECT team_id t, wins w, losses l, points_for pf, points_against pa FROM standings WHERE league_id = '${lg}'`)
  const st = await table(); check('league: standings add up', st.reduce((a, x) => a + x.w, 0) === 3 && st.reduce((a, x) => a + x.l, 0) === 3 && st.reduce((a, x) => a + x.pf - x.pa, 0) === 0, `${st.reduce((a, x) => a + x.w, 0)} wins`)

  const money = async () => invariants(await dbState(id), 300, 6)
  const roster = async t => rows(`SELECT id, pokemon_id p, pokemon_name n, cost c FROM picks WHERE team_id = '${t}' ORDER BY cost`)
  // KOs of the first match, by the home coach.
  const mon = (await roster(m1.h))[0], foe = (await roster(m1.a))[0]
  await owner(m1.h).app.kos.MatchKOService.recordMatchStats({ matchId: m1.id, homeTeamId: m1.h, awayTeamId: m1.a, winnerTeamId: m1.h,
    games: [{ gameNumber: 1, winnerTeamId: m1.h, homeScore: 1, awayScore: 0 }], gameKOs: { 1: { home: [{ pickId: mon.id, koCount: 2, faintedCount: 1 }], away: [{ pickId: foe.id, koCount: 1, faintedCount: 0 }] } },
    picks: [[mon, m1.h], [foe, m1.a]].map(([x, teamId]) => ({ id: x.id, teamId, pokemonId: x.p, pokemonName: x.n })) })
  const kos = () => one(`SELECT count(*) c, coalesce(sum(ko_count), 0) s FROM match_pokemon_kos WHERE match_id = '${m1.id}'`)
  const k0 = await kos(); check('league: KOs of the match are saved', k0.c > 0, JSON.stringify(k0))

  const [A, B] = ps.slice(2, 4), [ta, tb] = [teamOf(A), teamOf(B)]
  const swap = async () => { const [x, y] = [(await roster(ta))[1], (await roster(tb))[1]]; return { x, y } }
  const one1 = await swap()
  const t1 = await T(A).proposeTrade(lg, ta, tb, [one1.x.id], [one1.y.id], ta, 1)
  check('league: the sender cannot accept their own offer', !!await refused(T(A).respondToTrade(t1.id, true)))
  const acc = await settle([1, 2].map(() => T(B).respondToTrade(t1.id, true)))
  const at = await one(`SELECT status FROM trades WHERE id = '${t1.id}'`), moved = (await roster(tb)).some(p => p.id === one1.x.id) && (await roster(ta)).some(p => p.id === one1.y.id)
  check('league: a double accept completes the trade once', at.status === 'completed' && moved, acc.map(x => x.error ?? 'ok').join(' / '))
  const afterTrade = await money()
  if (has(66)) check('league: budgets follow the trade', !afterTrade.length, afterTrade.join('; ')); else note(`before 066 a trade leaves budgets alone: ${afterTrade.length ? 'they no longer add up' : 'equal prices'}`)
  const two = await swap()
  const rival = ps[4], tr = teamOf(rival), ry = (await roster(tr))[1]
  const [o1, o2] = [await T(A).proposeTrade(lg, ta, tb, [two.x.id], [two.y.id], ta, 1), await T(A).proposeTrade(lg, ta, tr, [two.x.id], [ry.id], ta, 1)]
  const cross = await settle([T(B).respondToTrade(o1.id, true), T(rival).respondToTrade(o2.id, true)])
  const where = await rows(`SELECT team_id t FROM picks WHERE id = '${two.x.id}'`), dones = (await rows(`SELECT status FROM trades WHERE id IN ('${o1.id}', '${o2.id}')`)).filter(x => x.status === 'completed').length
  check('league: the same Pokemon in two offers accepted at once goes once', where.length === 1 && dones === 1, `${dones} completed: ${cross.map(x => x.error ?? 'ok').join(' / ')}`)
  if (has(66) && build === 'new') {
    await settings({ tradeVetoHours: 24 })
    const three = await swap(), t3 = await T(A).proposeTrade(lg, ta, tb, [three.x.id], [three.y.id], ta, 1)
    await T(B).respondToTrade(t3.id, true, true)
    const held = await one(`SELECT status, completed_at c FROM trades WHERE id = '${t3.id}'`)
    check('league: with a veto window an accepted trade waits', held.status === 'accepted' && !held.c)
    check('league: a coach cannot veto', !!await refused(T(B).approveTrade(t3.id, B.id, false)))
    await T(host).approveTrade(t3.id, host.id, false, 'no')
    const veto = await one(`SELECT status FROM trades WHERE id = '${t3.id}'`)
    check('league: the commissioner vetoes, nothing moves', veto.status === 'rejected' && (await roster(ta)).some(p => p.id === three.x.id), veto.status)
    await settings({ tradeVetoHours: 0 })
  }

  // Two claims for one free agent at the same moment.
  const taken = new Set((await rows(`SELECT pokemon_id p FROM picks WHERE draft_id = '${id}'`)).map(x => x.p)), free = pool.filter(x => !taken.has(x.id)).reverse()
  const claim = async (p, m, drop) => W(p).claimPokemon(lg, teamOf(p), m.id, m.name, m.cost, drop.id)
  const [C, D] = ps.slice(5, 7), [dc, dd] = [(await roster(teamOf(C))).at(-1), (await roster(teamOf(D))).at(-1)]
  const cl = await settle([claim(C, free[0], dc), claim(D, free[0], dd), claim(C, free[0], dc)])
  const own = await rows(`SELECT team_id t FROM picks WHERE draft_id = '${id}' AND pokemon_id = '${free[0].id}'`)
  check('league: three claims for one free agent: one owner', own.length === 1 && cl.filter(x => x.ok).length === 1, cl.map(x => x.error ?? 'ok').join(' / '))
  const afterClaim = await money(); if (has(66)) check('league: budgets follow the claim', !afterClaim.length, afterClaim.join('; '))

  // Dropping a Pokemon that has KOs.
  const H = owner(m1.h), now = (await roster(m1.h)).find(p => p.id === mon.id)
  if (now) {
    const board = () => H.app.stats?.LeagueStatsService.getLeaguePokemonStats(lg) ?? [], board0 = await board()
    await claim(H, free[1], mon)
    H.app.stats?.LeagueStatsService.clearCache?.()
    const k1 = await kos(), board1 = await board(), name = b => b.find(x => x.pickId === mon.id)
    if (has(69)) {
      check('league: dropping a Pokemon keeps its KO rows', JSON.stringify(k0) === JSON.stringify(k1), `${JSON.stringify(k0)} -> ${JSON.stringify(k1)}`)
      if (build === 'new') check('league: its KOs are still credited to it', !!name(board1) && name(board1).totalKOs === 2, `${name(board0)?.totalKOs} -> ${name(board1)?.totalKOs} KOs, ${name(board1)?.pokemonName}`)
    } else note(`before 069 a drop deletes KO rows: ${JSON.stringify(k0)} -> ${JSON.stringify(k1)}`)
  }

  if (has(66) && build === 'new') { // the weekly run: every first claim before any second, the worst team first in each round; a failed first claim does not move the second up
    await settings({ waiverPriority: 'inverse_standings', waiverRunDay: 3, waiverRunTime: '09:00' })
    const order = await W(host).getClaimOrder(lg), [worst, second] = [owner(order[0]), owner(order[1])]
    const d1 = await roster(order[0]), d2 = await roster(order[1]), [f1, f2] = [free[4], free[5]]
    const q = (p, m, drop) => W(p).queueClaim(lg, teamOf(p), { id: m.id, name: m.name, cost: m.cost }, { pickId: drop.id, pokemonId: drop.p, name: drop.n })
    await q(second, f1, d2[0]); await q(second, f2, d2[1]); await q(worst, f1, d1[0]); await q(worst, f2, d1[1])
    const [viewer, own2] = second === host ? [worst, order[0]] : [second, order[1]] // the host is the commissioner, who may read every claim
    const pending = async p => (await p.db.from('waiver_claims').select('team_id').eq('league_id', lg).eq('status', 'pending')).data
    const seen = await pending(viewer), all = await pending(host)
    check('league: pending claims stay private', seen.length === 2 && seen.every(x => x.team_id === own2) && all.length === 4, `${seen.length} visible to a claimant, ${all.length} to the commissioner`)
    check('league: an instant claim is refused while claims are weekly', !!await refused(claim(C, free[7], (await roster(teamOf(C)))[0])))
    check('league: a player cannot run the claims', !!await refused(W(worst === host ? second : worst).runClaims(lg)) || worst === host)
    const runs = await settle([W(host).runClaims(lg), W(host).runClaims(lg)])
    const got = await rows(`SELECT pokemon_id p, team_id t FROM picks WHERE draft_id = '${id}' AND pokemon_id IN ('${f1.id}', '${f2.id}')`)
    check('league: two runs at once: one owner each, in the order of the rule', got.length === 2 && got.every(x => x.t === order[0]), runs.map(x => x.error ?? x.value).join(' / '))
    const left = await one(`SELECT count(*) c FROM waiver_claims WHERE league_id = '${lg}' AND status = 'pending'`); check('league: no claim is left waiting', left.c === 0, left.c)
    const m = await money(); check('league: budgets and rosters hold after the weekly run', !m.length, m.join('; '))
  }
  const audit = await one(`SELECT count(*) c, count(DISTINCT pokemon_id) d FROM picks WHERE draft_id = '${id}'`)
  check('league: 48 Pokemon, 48 owners at the end', audit.c === 48 && audit.d === 48, JSON.stringify(audit))

  // Deleting: a league with processed claims, kept KO history and trades, and its draft.
  check('league: a player cannot delete it', !!await refused(L(ps[1]).deleteLeague(lg, ps[1].id)))
  const gone = await refused(L(host).deleteLeague(lg, host.id))
  const rest = await one(`SELECT (SELECT count(*) FROM leagues WHERE id = '${lg}') l, (SELECT count(*) FROM drafts WHERE id = '${id}') d, (SELECT count(*) FROM waiver_claims WHERE league_id = '${lg}') c, (SELECT count(*) FROM picks WHERE draft_id = '${id}') p${has(69) ? `, (SELECT count(*) FROM dropped_picks WHERE draft_id = '${id}') x` : ''}`)
  if (!has(69)) note(`before 069 a league with claims cannot be deleted: ${gone}`)
  else check('league: deleting it removes claims, trades and history with it', !gone && rest.l === 0 && rest.c === 0 && !rest.x, gone ?? JSON.stringify(rest))
}

const want = n => !only || only.includes(n)
const guard = async (n, f) => { try { return await f() } catch (e) { check(`${n}: finished`, false, e.stack?.split('\n').slice(0, 5).join(' | ')) } }
const states = await Promise.all([outsider('guest', anonClient()), outsider('stranger', signedClient(`pl_${run}_stranger`))])
note(`outsiders listening: ${states.join()}`)
await Promise.all([
  want('snake') && guard('snake', snake).then(r => r && want('season') !== false && guard('league', () => season(r))),
  want('auction') && guard('auction', auction), want('queue') && guard('queue', queue),
])
await sleep(1500)
const mine = new Set((await rows(`SELECT id FROM drafts WHERE host_id LIKE 'pl_${run}%'`)).map(r => r.id)); privateDrafts.forEach(d => mine.add(d))
const text = e => JSON.stringify(e.row), told = leaks.filter(e => e.type !== 'DELETE' && text(e).includes(run) || [...mine].some(d => text(e).includes(d)))
const tables = [...new Set(told.map(e => e.table))]
if (has(68)) check('privacy: outsiders received no event from a private room', !told.filter(e => e.table !== 'user_profiles').length, tables.map(t => `${t} ${told.filter(e => e.table === t).length}`).join(', ') || `${leaks.length} other events`)
else note(`before 068 outsiders receive private rooms' events: ${tables.map(t => `${t} ${told.filter(e => e.table === t).length}`).join(', ')}`)
const deletes = leaks.filter(e => e.type === 'DELETE'), more = deletes.filter(e => Object.keys(e.old ?? {}).some(k => k !== 'id'))
check('privacy: DELETE events carry an id only', !more.length, `${deletes.length} events${more.length ? `, ${JSON.stringify(more[0])}` : ''}`)
if (has(69)) { const p = told.filter(e => e.table === 'user_profiles').flatMap(e => Object.keys(e.row)); check('privacy: profile events hold no private column', !p.some(k => ['email', 'is_admin', 'preferences', 'stats'].includes(k)), [...new Set(p)].join()) }
await finish(`play-${build}-${level}-${only ?? 'all'}`)

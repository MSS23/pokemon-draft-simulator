// Server code against the real PostgREST: creating rooms with retries, a whole tournament with double clicks,
// admin list paging and search, the account export, the cron sweep and league upkeep broadcasts.
import { check, note, sql, one, rows, service, player, players, refused, settle, sleep, until, finish, backdate } from './lib.mjs'

// Digits that no word filter reads as a word: names are checked.
const run = Array.from({ length: 6 }, () => '234679'[Math.floor(Math.random() * 6)]).join('')
const id = n => `rt_${run}_${n}`
const { c: level } = await one(`SELECT count(*) c FROM _migrations`)
note(`migrations in the ledger: ${level}`)

async function tournament() {
  const ps = await players([1, 2, 3, 4, 5].map(n => id(`t${n}`)))
  const [host, ...others] = ps
  const body = { name: `Cup ${run}`, formatId: 'vgc-reg-md', tournamentType: 'single-elimination', matchFormat: 'best_of_1', hostName: 'Host One' }
  const first = await host.api('/api/tournament/create', body).catch(e => e)
  if (!check('tournament: create', !!first.leagueId, first.message ?? first.roomCode)) return
  const again = await host.api('/api/tournament/create', body).catch(e => e)
  check('tournament: a retry returns the same tournament', again.leagueId === first.leagueId && again.roomCode === first.roomCode, again.message ?? '')
  const foreign = await others[0].api('/api/tournament/create', body)
  check('tournament: the same body from someone else is another tournament', foreign.leagueId !== first.leagueId)
  const { c } = await one(`SELECT count(*) c FROM leagues l JOIN drafts d ON d.id = l.draft_id WHERE d.host_id = '${host.id}'`)
  check('tournament: one row after two creates', c === 1, c)

  const joins = await settle(others.map((p, i) => p.api('/api/draft/join', { roomCode: first.roomCode, teamName: `T ${i + 2}`, displayName: `Player ${i + 2}`, asSpectator: false })))
  check('tournament: four players join at once', joins.every(j => j.ok), joins.filter(j => !j.ok).map(j => j.error).join('; '))
  check('tournament: a player cannot start it', /host/i.test(await refused(others[0].api('/api/tournament/start', { leagueId: first.leagueId })) ?? ''))
  const starts = await settle([1, 2].map(() => host.api('/api/tournament/start', { leagueId: first.leagueId })))
  check('tournament: double start', starts.some(s => s.ok), starts.map(s => s.ok ? 'ok' : s.error).join(' / '))
  const bracket = async () => (await one(`SELECT settings->'tournament' t, status FROM leagues WHERE id = '${first.leagueId}'`))
  const before = await bracket()
  const third = await settle([host.api('/api/tournament/start', { leagueId: first.leagueId })])
  check('tournament: starting again keeps the bracket', JSON.stringify((await bracket()).t) === JSON.stringify(before.t), third[0].ok ? 'ok' : third[0].error)
  const open = () => rows(`SELECT m.id, m.home_team_id h, m.away_team_id a, m.status, h.owner_id ho, a.owner_id ao FROM matches m JOIN teams h ON h.id = home_team_id JOIN teams a ON a.id = away_team_id WHERE league_id = '${first.leagueId}' AND m.status <> 'completed' ORDER BY week_number, match_number`)
  const dup = await one(`SELECT count(*) n, count(DISTINCT notes::jsonb->>'bracketMatchId') d FROM matches WHERE league_id = '${first.leagueId}'`)
  check('tournament: no duplicate match rows after the double start', dup.n === dup.d, `${dup.n} rows, ${dup.d} pairings`)

  const byId = Object.fromEntries(ps.map(p => [p.id, p]))
  let played = 0
  for (let round = 0; round < 6; round++) {
    const list = await open()
    if (!list.length) break
    for (const m of list) {
      const home = byId[m.ho], away = byId[m.ao], report = { leagueId: first.leagueId, matchId: m.id, winnerId: m.h, score: { home: 4, away: 1 } }
      if (!played) check('tournament: one player alone cannot advance the bracket', /both players/i.test(await refused(home.api('/api/tournament/report', report)) ?? ''))
      const result = { homeScore: 4, awayScore: 1, winnerTeamId: m.h, series: [1, 0] }
      if (!played) {
        const wrong = await away.app.leagues.LeagueService.submitMatchResult(m.id, m.a, { ...result, winnerTeamId: m.a, homeScore: 1, awayScore: 4, series: [0, 1] })
        const mine = await home.app.leagues.LeagueService.submitMatchResult(m.id, m.h, result)
        check('tournament: a mismatch is disputed, not completed', wrong.status === 'pending' && mine.status === 'disputed', `${wrong.status}, ${mine.status}`)
      } else await home.app.leagues.LeagueService.submitMatchResult(m.id, m.h, result)
      const ok = await away.app.leagues.LeagueService.submitMatchResult(m.id, m.a, result)
      if (ok.status !== 'confirmed') check('tournament: both sides agree', false, ok.status)
      const reports = await settle([home, away, home].map(p => p.api('/api/tournament/report', report)))
      if (!reports.some(r => r.ok)) check('tournament: report', false, reports.map(r => r.error).join(' / '))
      if (!played) check('tournament: a triple report advances once', reports.some(r => r.ok), reports.map(r => r.ok ? 'ok' : r.error).join(' / '))
      played++
    }
  }
  const end = await bracket()
  const champion = end.t?.champion ?? end.t?.winner ?? end.t?.rounds?.at(-1)?.matches?.at(-1)?.winner
  check('tournament: five players, four matches, one champion', played === 4 && end.status === 'completed' && !!champion, `${played} matches, ${end.status}, ${JSON.stringify(champion)?.slice(0, 80)}`)
  const late = await refused(host.api('/api/tournament/start', { leagueId: first.leagueId }))
  check('tournament: a start after the end changes nothing', JSON.stringify((await bracket()).t) === JSON.stringify(end.t), late ?? 'ok')
  const table = await rows(`SELECT wins, losses FROM standings WHERE league_id = '${first.leagueId}'`)
  check('tournament: the standings hold every match', table.reduce((s, r) => s + r.wins, 0) === played && table.reduce((s, r) => s + r.losses, 0) === played, JSON.stringify(table))
}

async function createRoom() {
  const host = await player(id('c1'))
  const body = { name: `Room ${run}`, hostName: 'Host', teamName: 'Alpha', settings: { maxTeams: 4, draftType: 'points', timeLimit: 60, pokemonPerTeam: 6, budgetPerTeam: 300, formatId: 'vgc-reg-md' }, isPublic: false }
  const a = await host.api('/api/draft/create', body).catch(e => e), b = await host.api('/api/draft/create', body).catch(e => e)
  check('room: create, then a retry returns the same room', !!a.draftUuid && a.draftUuid === b.draftUuid && a.teamId === b.teamId, a.message ?? b.message ?? a.roomCode)
  const other = await host.api('/api/draft/create', { ...body, name: `Room ${run} b` })
  check('room: another setup is another room', other.draftUuid !== a.draftUuid)
  await sql(`UPDATE drafts SET created_at = now() - interval '3 minutes' WHERE id = '${a.draftUuid}'`)
  const late = await host.api('/api/draft/create', body)
  check('room: the same setup after two minutes is a new room', late.draftUuid !== a.draftUuid)
  const once = { ...body, isPublic: true, password: undefined, attempt: crypto.randomUUID() }
  const pair = await settle([1, 2].map(() => host.api('/api/draft/create', once)))
  const made = pair.find(p => p.ok)?.value
  await sql(`UPDATE drafts SET created_at = now() - interval '10 minutes', is_public = false WHERE id = '${made?.draftUuid}'`)
  const again = await host.api('/api/draft/create', once).catch(e => e)
  check('room: one attempt is one room, however late the retry', !!made && again.draftUuid === made.draftUuid && pair.every(p => !p.ok || p.value.draftUuid === made.draftUuid), again.message ?? pair.map(p => p.error ?? 'ok').join(' / '))
  check('room: the retry publishes a finished room that was still private', (await one(`SELECT is_public p FROM drafts WHERE id = '${made?.draftUuid}'`)).p === true)
}

async function adminList() {
  const admin = await player(id('admin'))
  // The list reads as the signed-in admin; RLS shows that account public drafts and its own.
  await sql(`INSERT INTO drafts (name, host_id, format, room_code, status, is_public, created_at)
    SELECT CASE WHEN g % 60 = 0 THEN '100%_"odd", (name) \\ ' || g ELSE 'Paging ${run} ' || g END, '${admin.id}', 'snake', 'p${run}' || g, 'setup', false,
           CASE WHEN g > 240 THEN NULL ELSE date_trunc('second', now()) - (g / 30) * interval '1 minute' END FROM generate_series(1, 260) g`)
  const { loadDraftPage } = admin.app.admin
  const walk = async search => {
    const all = []; let after, first
    for (let i = 0; i < 60; i++) {
      const page = await loadDraftPage(search, after)
      first ??= page
      all.push(...page.drafts)
      if (!page.drafts.length) break
      after = page.drafts.at(-1)
      // A draft made while the admin is paging must not shift the pages.
      if (i === 1 && search) await sql(`INSERT INTO drafts (name, host_id, format, room_code, status) VALUES ('Paging ${run} new ${search.length}', '${admin.id}', 'snake', 'n${run}${search.length}', 'setup')`)
    }
    return { all, first }
  }
  const everything = await walk('').catch(e => e)
  if (everything instanceof Error || everything.message) return check('admin list: paging', false, everything.message)
  const visible = (await admin.db.from('drafts').select('id', { count: 'exact', head: true })).count
  const unique = new Set(everything.all.map(d => d.id)).size
  check('admin list: every draft once, over equal and empty dates', unique === everything.all.length && unique === visible && everything.first.total === visible, `${everything.all.length} read, ${unique} unique, ${visible} visible`)
  const named = await walk(`Paging ${run}`)
  check('admin list: search pages without gaps while drafts are added', new Set(named.all.map(d => d.id)).size === named.all.length && named.all.length === 256 && named.first.matching === 256, `${named.all.length} read, ${named.first.matching} counted`)
  for (const [text, want] of [['100%_', 4], ['"odd", (name)', 4], ['\\ ', 4], ['%', 4], ['_', 4], [`P${run}17`.toUpperCase(), 11], ['no such draft', 0], [',id.gt.0', 0]]) {
    const r = await loadDraftPage(text).catch(e => e)
    const got = r.drafts?.length
    check(`admin list: search ${JSON.stringify(text)}`, got === want, r.message ?? `${got} of ${want}`)
  }
}

async function exportAccount() {
  const me = await player(id('ex'))
  await sql(`INSERT INTO drafts (name, host_id, format, room_code, settings) SELECT 'Export ' || g, '${me.id}', 'snake', 'x${run}' || g, '{}' FROM generate_series(1, 1203) g;
    INSERT INTO teams (draft_id, name, owner_id, budget_remaining, draft_order) SELECT id, 'Mine', '${me.id}', 10, 1 FROM drafts WHERE host_id = '${me.id}';
    INSERT INTO picks (draft_id, team_id, pokemon_id, pokemon_name, cost, pick_order, round) SELECT draft_id, id, r::text, 'X', 1, r, r FROM teams, generate_series(1, 2) r WHERE owner_id = '${me.id}';`)
  const t = Date.now(), out = await me.api('/api/user/export', null, 'GET').catch(e => e)
  check('export: more than 1,000 rows arrive complete', out.hostedDrafts?.length === 1203 && out.teams?.length === 1203 && out.picks?.length === 2406,
    out.message ?? `${out.hostedDrafts.length} drafts, ${out.teams.length} teams, ${out.picks.length} picks in ${Date.now() - t} ms`)
  check('export: each row once', new Set(out.picks?.map(p => p.id)).size === out.picks?.length)
}

async function ticks() {
  const ps = await players([1, 2, 3].map(n => id(`k${n}`)))
  const room = await ps[0].api('/api/draft/create', { name: `Tick ${run}`, hostName: 'H', teamName: 'A', settings: { maxTeams: 3, draftType: 'points', timeLimit: 30, pokemonPerTeam: 6, budgetPerTeam: 300, formatId: 'vgc-reg-md' }, isPublic: false })
  for (const p of ps.slice(1)) await p.api('/api/draft/join', { roomCode: room.roomCode, teamName: p.id, displayName: p.id, asSpectator: false })
  await ps[0].app.life.startDraft(room.draftId)
  const state = () => one(`SELECT current_turn t, status, (SELECT count(*) FROM picks WHERE draft_id = d.id) n FROM drafts d WHERE id = '${room.draftUuid}'`)
  const expire = () => backdate(room.draftUuid)
  const wrong = []
  for (let i = 0; i < 6; i++) {
    await expire(); const b = await state()
    const all = await settle(Array.from({ length: 6 }, (_, k) => ps[k % 3].app.tick.processDraftTick(room.draftUuid)))
    const a = await state()
    if (a.n !== b.n + 1 || a.t !== b.t + 1) wrong.push(`turn ${b.t} -> ${a.t}, picks ${b.n} -> ${a.n}`)
    wrong.push(...all.filter(x => !x.ok).map(x => x.error))
  }
  check('tick: six at once on an expired turn make one pick and one step, six times', !wrong.length, wrong.join('; '))
  await expire(); const b = await state()
  const cron = () => ps[0].fetch('/api/cron/draft-tick', { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } }).then(async r => ({ status: r.status, body: await r.json() }))
  const sweeps = await Promise.all([cron(), cron()])
  const a = await state()
  check('cron: two sweeps at once', sweeps.every(s => s.status === 200) && a.n === b.n + 1 && a.t === b.t + 1, `HTTP ${sweeps.map(s => s.status)}, turn ${b.t} -> ${a.t}, picks ${b.n} -> ${a.n}, ${JSON.stringify(sweeps[0].body).slice(0, 160)}`)
  check('cron: refused without the secret', (await ps[0].fetch('/api/cron/draft-tick', {})).status === 401)
  const dup = await one(`SELECT count(*) c, count(DISTINCT pokemon_id) d, count(DISTINCT pick_order) o FROM picks WHERE draft_id = '${room.draftUuid}'`)
  check('tick: no double pick', dup.c === dup.d && dup.c === dup.o, JSON.stringify(dup))
}

async function upkeep() {
  if (!(await one(`SELECT 1 x FROM _migrations WHERE name LIKE '066%'`))) return note('upkeep needs 066, skipped')
  const [a, b, stranger] = await players([id('u1'), id('u2'), id('u3')])
  const lg = crypto.randomUUID(), dr = crypto.randomUUID(), [ta, tb] = [crypto.randomUUID(), crypto.randomUUID()]
  await sql(`INSERT INTO drafts (id, name, host_id, format, room_code, is_public, settings) VALUES ('${dr}', 'Upkeep', '${a.id}', 'snake', 'u${run}', false, '{"maxPokemonPerTeam":6,"formatId":"vgc-reg-md"}');
    INSERT INTO teams (id, draft_id, name, owner_id, budget_remaining, draft_order) VALUES ('${ta}', '${dr}', 'A', '${a.id}', 50, 1), ('${tb}', '${dr}', 'B', '${b.id}', 50, 2);
    INSERT INTO participants (draft_id, user_id, display_name, team_id, is_host) VALUES ('${dr}', '${a.id}', 'A', '${ta}', true), ('${dr}', '${b.id}', 'B', '${tb}', false);
    INSERT INTO picks (draft_id, team_id, pokemon_id, pokemon_name, cost, pick_order, round) VALUES ('${dr}', '${ta}', '6', 'Charizard', 10, 1, 1), ('${dr}', '${tb}', '445', 'Garchomp', 15, 2, 1);
    INSERT INTO leagues (id, draft_id, name, league_type, status, current_week, total_weeks, settings) VALUES ('${lg}', '${dr}', 'Upkeep', 'single', 'active', 1, 5, '{"enableTrades":true,"weeklyTradeDeadline":false,"tradeVetoHours":12}');
    INSERT INTO league_teams (league_id, team_id) VALUES ('${lg}', '${ta}'), ('${lg}', '${tb}');`)
  const [pa, pb] = [(await one(`SELECT id FROM picks WHERE team_id='${ta}'`)).id, (await one(`SELECT id FROM picks WHERE team_id='${tb}'`)).id]
  const heard = { member: [], stranger: [] }, state = { member: [], stranger: [] }
  const channels = []
  for (const [who, p] of [['member', b], ['stranger', stranger]]) for (const topic of [`league-trades:${lg}`, `league-roster-invalidate:${lg}`]) {
    await p.db.realtime.setAuth()
    const ch = p.db.channel(topic, { config: { private: true } }).on('broadcast', { event: '*' }, m => heard[who].push(`${topic.split(':')[0]} ${m.event}`))
    channels.push(ch)
    await new Promise(r => { ch.subscribe(s => { if (s !== 'CLOSED') { state[who].push(s); r() } }); setTimeout(r, 8000) })
  }
  check('upkeep: the member joins both league topics', state.member.filter(s => s === 'SUBSCRIBED').length === 2, state.member)
  check('upkeep: a stranger is refused', !state.stranger.includes('SUBSCRIBED'), state.stranger)
  const trade = await a.app.trades.TradeService.proposeTrade(lg, ta, tb, [pa], [pb], ta, 1)
  await b.app.trades.TradeService.respondToTrade(trade.id, true, tb)
  const held = await one(`SELECT status, completed_at, veto_ends_at FROM trades WHERE id = '${trade.id}'`)
  check('upkeep: an accepted trade waits for the veto window', held.status === 'accepted' && !held.completed_at && !!held.veto_ends_at, JSON.stringify(held))
  await sleep(1500); heard.member.length = 0
  await sql(`UPDATE trades SET veto_ends_at = now() - interval '1 minute' WHERE id = '${trade.id}'`)
  await Promise.all([a.app.upkeep.runLeagueUpkeep(service), b.app.upkeep.runLeagueUpkeep(service)])
  const done = await one(`SELECT status FROM trades WHERE id = '${trade.id}'`)
  check('upkeep: two runs at once complete the due trade once', done.status === 'completed' && (await one(`SELECT team_id t FROM picks WHERE id='${pa}'`)).t === tb, done.status)
  await until(() => new Set(heard.member.map(h => h.split(' ')[0])).size === 2, 5000)
  check('upkeep: the member receives the broadcast on both topics', new Set(heard.member.map(h => h.split(' ')[0])).size === 2, heard.member.join(', ') || 'nothing')
  check('upkeep: the stranger receives nothing', !heard.stranger.length, heard.stranger)
  const money = await rows(`SELECT budget_remaining b FROM teams WHERE draft_id='${dr}' ORDER BY draft_order`)
  check('upkeep: both budgets moved with the trade', money[0].b === 45 && money[1].b === 55, JSON.stringify(money))
}

const parts = { tournament, createRoom, adminList, exportAccount, ticks, upkeep }
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7).split(',')
const play = names => Promise.all(Object.entries(parts).filter(([n]) => names(n) && (!only || only.includes(n))).map(async ([n, f]) => { try { await f() } catch (e) { check(`${n}: finished`, false, e.stack?.split('\n').slice(0, 4).join(' | ')) } }))
await play(n => n !== 'adminList')
await play(n => n === 'adminList') // alone: it counts the public drafts while it pages, and createRoom publishes one
await finish('routes')

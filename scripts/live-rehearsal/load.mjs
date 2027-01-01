// Part 4: many snake drafts at once, every player on their own supabase-js client with the app's subscriptions and refetches.
//   node load.mjs [--drafts=20] [--clients=8] [--seconds=45] [--every=3] [--limits=500,100] [--lookup=ilike|in]
// One round per Realtime limit (events per second of the whole project: 500 on Supabase Pro, 100 on Free).
import { execFileSync } from 'node:child_process'
import { PROJECT, check, note, sql, one, rows, signedClient, finish, pct, realtimeLimit, settle, sleep } from './lib.mjs'

const opt = (n, d) => process.argv.find(a => a.startsWith(`--${n}=`))?.split('=')[1] ?? d
const D = Number(opt('drafts', 20)), C = Number(opt('clients', 8)), SECONDS = Number(opt('seconds', 45)), EVERY = Number(opt('every', 3)) * 1000
const LOOKUP = opt('lookup', 'in') // how a room is found by its code: in is what getDraftState sends; ilike reads every draft
const find = (q, code) => LOOKUP === 'in' ? q.in('room_code', [code.toLowerCase(), code.toUpperCase()]) : q.ilike('room_code', code)
const STATE = `*, teams(*), participants(id, created_at, draft_id, user_id, display_name, team_id, is_host, is_admin, last_seen), picks(*), auctions(*)`
const level = (await rows(`SELECT name FROM _migrations`)).map(r => r.name.slice(0, 3)).sort().at(-1)

async function round(limit) {
  await realtimeLimit(limit)
  const run = Math.random().toString(36).slice(2, 6)
  await sql(`BEGIN; SET LOCAL session_replication_role = replica;
    INSERT INTO drafts (name, host_id, format, status, max_teams, budget_per_team, room_code, is_public, settings, current_turn, turn_started_at)
      SELECT 'load ${run} ' || d, 'load_${run}_' || d || '_1', 'snake', 'active', ${C}, 500, 'z${run.slice(0, 3)}' || lpad(d::text, 2, '0'), false, '{"timeLimit":300,"maxPokemonPerTeam":10,"pokemonPerTeam":10,"formatId":"vgc-reg-md","draftType":"points"}', 1, now() FROM generate_series(1, ${D}) d;
    INSERT INTO teams (draft_id, name, owner_id, budget_remaining, draft_order) SELECT d.id, 'T' || t, regexp_replace(d.host_id, '1$', t::text), 500, t FROM drafts d, generate_series(1, ${C}) t WHERE d.name LIKE 'load ${run} %';
    INSERT INTO participants (draft_id, user_id, display_name, team_id, is_host) SELECT draft_id, owner_id, owner_id, id, draft_order = 1 FROM teams WHERE owner_id LIKE 'load_${run}_%';
    INSERT INTO pokemon_tiers (draft_id, pokemon_id, pokemon_name, cost, is_legal) SELECT d.id, t.pokemon_id, t.pokemon_name, t.cost, true FROM drafts d, (SELECT DISTINCT ON (pokemon_id) * FROM pokemon_tiers WHERE draft_id = (SELECT draft_id FROM pokemon_tiers GROUP BY 1 ORDER BY count(*) DESC LIMIT 1)) t WHERE d.name LIKE 'load ${run} %';
    COMMIT; ANALYZE;`)
  const drafts = await rows(`SELECT id, room_code code, host_id host FROM drafts WHERE name LIKE 'load ${run} %'`)
  const pool = await rows(`SELECT pokemon_id id, pokemon_name name, cost FROM pokemon_tiers WHERE draft_id = '${drafts[0].id}' AND cost <= 25 ORDER BY cost`)
  const everyone = drafts.flatMap(d => Array.from({ length: C }, (_, i) => ({ d, seat: i + 1, id: d.host.replace(/1$/, i + 1), events: 0, seen: new Map() })))
  const lat = { pick: [], refetch: [], deliver: [] }, errors = []; let refetches = 0
  const connect = async c => {
    c.db = signedClient(c.id); await c.db.realtime.setAuth()
    let busy = false, again = false
    const refresh = async () => {
      if (busy) { again = true; return } busy = true
      do { again = false; refetches++
        const t = performance.now(), { data, error } = await find(c.db.from('drafts').select(STATE), c.d.code).maybeSingle()
        lat.refetch.push(performance.now() - t)
        if (error) errors.push(`refetch: ${error.message}`); else if (data) { c.view = data } else errors.push('refetch: no row')
        await sleep(300)
      } while (again)
      busy = false
    }
    c.refresh = refresh
    let ch = c.db.channel(`draft:${c.d.id}`, { config: { private: true, presence: { key: c.id } } })
    for (const t of ['drafts', 'teams', 'picks', 'participants', 'auctions']) ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: t, filter: `${t === 'drafts' ? 'id' : 'draft_id'}=eq.${c.d.id}` }, e => {
      c.events++; if (t === 'picks' && e.new?.pokemon_id) c.seen.set(e.new.pokemon_id, performance.now()); void refresh()
    })
    c.state = await new Promise(r => { ch.subscribe(s => r(s)); setTimeout(() => r('TIMEOUT'), 20000) })
    await ch.track({ user: c.id }); await refresh()
  }
  const t0 = performance.now()
  for (let i = 0; i < everyone.length; i += 40) await Promise.all(everyone.slice(i, i + 40).map(connect))
  note(`${everyone.length} clients in ${D} rooms connected in ${Math.round(performance.now() - t0)} ms`)
  check(`load ${limit}/s: every client joins its private room`, everyone.every(c => c.state === 'SUBSCRIBED'), everyone.filter(c => c.state !== 'SUBSCRIBED').length)
  await sleep(2000)
  const scans = `SELECT relname t, seq_scan s, seq_tup_read r, idx_scan i FROM pg_stat_user_tables WHERE schemaname = 'public'`
  await sql(`SELECT extensions.pg_stat_statements_reset()`)
  const s0 = await rows(scans), e0 = errors.length, start = Date.now(); lat.refetch.length = 0; refetches = 0; everyone.forEach(c => { c.events = 0 })
  const made = []
  await Promise.all(drafts.map(async (d, k) => {
    const cs = everyone.filter(c => c.d === d); await sleep((k / D) * EVERY)
    for (let turn = 1; Date.now() - start < SECONDS * 1000 && turn <= C * 10; turn++) {
      const r = Math.floor((turn - 1) / C), i = (turn - 1) % C, c = cs[r % 2 ? C - 1 - i : i], m = pool[turn - 1]
      const t = performance.now()
      const { data, error } = await c.db.rpc('make_draft_pick', { p_draft_id: d.id, p_team_id: c.view.teams.find(x => x.owner_id === c.id).id, p_user_id: c.id, p_pokemon_id: m.id, p_pokemon_name: m.name, p_cost: m.cost, p_expected_turn: turn })
      const end = performance.now(); lat.pick.push(end - t)
      if (error || !data?.success) { errors.push(`pick: ${error?.message ?? data?.error}`); break }
      made.push({ d, p: m.id, at: end, cs })
      await sleep(Math.max(0, EVERY - (performance.now() - t)))
    }
  }))
  await sleep(4000)
  const took = (Date.now() - start) / 1000, s1 = await rows(scans)
  for (const x of made) for (const c of x.cs) if (c.seen.has(x.p)) lat.deliver.push(Math.max(0, c.seen.get(x.p) - x.at))
  const wanted = made.length * C, lost = wanted - lat.deliver.length, truth = await rows(`SELECT draft_id d, count(*)::int n FROM picks WHERE draft_id IN (${drafts.map(d => `'${d.id}'`)}) GROUP BY 1`)
  const stale = everyone.filter(c => c.view.picks.length !== (truth.find(x => x.d === c.d.id)?.n ?? 0)).length
  const warned = (() => { try { return execFileSync('docker', ['logs', '--since', `${Math.ceil(took) + 5}s`, `supabase_realtime_${PROJECT}`], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 }).toString().split('RateLimitReached').length - 1 } catch { return '?' } })()
  note(`${made.length} picks in ${Math.round(took)} s (${(made.length / took).toFixed(1)}/s), ${refetches} refetches, ${everyone.reduce((a, c) => a + c.events, 0)} row events delivered (${Math.round(everyone.reduce((a, c) => a + c.events, 0) / took)}/s)`)
  note(`pick p50 ${pct(lat.pick, 0.5)} p95 ${pct(lat.pick, 0.95)} max ${pct(lat.pick, 1)} ms; event after the pick p50 ${pct(lat.deliver, 0.5)} p95 ${pct(lat.deliver, 0.95)} ms; refetch p50 ${pct(lat.refetch, 0.5)} p95 ${pct(lat.refetch, 0.95)} ms`)
  check(`load ${limit}/s: no call fails`, errors.length === e0, `${errors.length - e0} errors ${errors.slice(e0, e0 + 2)}`)
  check(`load ${limit}/s: picks stay under a second at p95`, pct(lat.pick, 0.95) < 1000, `${pct(lat.pick, 0.95)} ms`)
  const ok = !lost && !stale, line = `${lost} of ${wanted} pick events lost, ${stale} of ${everyone.length} clients left with an old room, rate limit hit ${warned} times`
  if (limit >= 500) check(`load ${limit}/s: every pick reaches every client`, ok, line); else note(`limit ${limit}/s: ${line}`)
  const holds = await one(`SELECT count(*)::int n FROM (SELECT t.id FROM teams t LEFT JOIN picks p ON p.team_id = t.id WHERE t.owner_id LIKE 'load_${run}_%' GROUP BY t.id HAVING t.budget_remaining + coalesce(sum(p.cost), 0) <> 500) x`)
  check(`load ${limit}/s: budgets add up`, holds.n === 0, holds.n)

  const top = await rows(`SELECT calls, round(mean_exec_time::numeric, 2) mean, round(max_exec_time::numeric, 1) max, round(total_exec_time::numeric) total, regexp_replace(left(query, 400), '\\s+', ' ', 'g') text FROM extensions.pg_stat_statements WHERE calls > 5 ORDER BY total_exec_time DESC LIMIT 6`)
  for (const q of top) note(`${String(q.total).padStart(7)} ms total, ${q.calls} calls, mean ${q.mean}, max ${q.max}: ${q.text.slice(0, 170)}`)
  const load = top.find(q => /pgrst_source.*"drafts"/.test(q.text))
  if (load) check(`load ${limit}/s: loading a room costs the database under 20 ms`, load.mean < 20, `mean ${load.mean} ms, ${load.calls} calls, ${(load.total / 1000 / took).toFixed(1)} CPU cores on average`)
  const diff = s1.map(a => { const b = s0.find(x => x.t === a.t); return { t: a.t, s: a.s - b.s, r: a.r - b.r, i: a.i - b.i } }).filter(x => x.r > 1000).sort((a, b) => b.r - a.r)
  note(`sequential scans: ${diff.slice(0, 6).map(x => `${x.t} ${x.s} scans, ${x.r} rows (index ${x.i})`).join('; ')}`)
  await Promise.all(everyone.map(c => c.db.removeAllChannels()))
  return drafts[0]
}

let sample
for (const limit of String(opt('limits', '500,100')).split(',').map(Number)) sample = await round(limit)
await realtimeLimit(2500)

// ---- The queries the pages run, explained as the role that runs them
const member = sample.host, lg = await one(`SELECT l.id, l.draft_id d, d.host_id h FROM leagues l JOIN drafts d ON d.id = l.draft_id WHERE l.league_type <> 'knockout' ORDER BY (SELECT count(*) FROM matches m WHERE m.league_id = l.id) DESC LIMIT 1`)
const plans = [
  ['room by code', member, `SELECT d.*, (SELECT json_agg(t) FROM teams t WHERE t.draft_id = d.id), (SELECT json_agg(t) FROM participants t WHERE t.draft_id = d.id), (SELECT json_agg(t) FROM picks t WHERE t.draft_id = d.id), (SELECT json_agg(t) FROM auctions t WHERE t.draft_id = d.id) FROM drafts d WHERE room_code ${LOOKUP === 'in' ? `IN ('${sample.code.toLowerCase()}', '${sample.code.toUpperCase()}')` : `ILIKE '${sample.code}'`}`],
  ['room by id', member, `SELECT * FROM drafts d WHERE id = '${sample.id}'`],
  ['picks of a room', member, `SELECT * FROM picks WHERE draft_id = '${sample.id}'`],
  ['price list of a room', member, `SELECT * FROM pokemon_tiers WHERE draft_id = '${sample.id}'`],
  ['public rooms, signed out', null, `SELECT id, name FROM drafts WHERE is_public AND status = 'active' ORDER BY updated_at DESC LIMIT 20`],
  ['my teams', lg.h, `SELECT t.*, (SELECT row_to_json(d) FROM drafts d WHERE d.id = t.draft_id) FROM teams t WHERE owner_id = '${lg.h}'`],
  ['schedule of a league', lg.h, `SELECT * FROM matches WHERE league_id = '${lg.id}'`],
  ['standings of a league', lg.h, `SELECT * FROM standings WHERE league_id = '${lg.id}'`],
  ['KOs of a league', lg.h, `SELECT * FROM match_pokemon_kos WHERE match_id IN (SELECT id FROM matches WHERE league_id = '${lg.id}')`],
  ['all leagues of a draft', lg.h, `SELECT * FROM leagues WHERE draft_id = '${lg.d}'`],
  ['every match, no filter', lg.h, `SELECT count(*) FROM matches`],
  ['every pick, no filter', lg.h, `SELECT count(*) FROM picks`],
]
for (const [name, id, q] of plans) {
  const out = await sql(`BEGIN; SET LOCAL ROLE ${id ? 'authenticated' : 'anon'}; SELECT set_config('request.jwt.claims', '{"sub":"${id ?? ''}","role":"authenticated"}', true); EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${q}; ROLLBACK;`)
  const plan = JSON.parse(out.slice(out.indexOf('[')))[0], seq = []
  const walk = n => { if (n['Node Type'] === 'Seq Scan') seq.push(`${n['Relation Name']} (${n['Actual Rows'] * n['Actual Loops']} kept, ${n['Rows Removed by Filter'] ?? 0} dropped)`); n.Plans?.forEach(walk) }
  walk(plan.Plan)
  note(`${name.padEnd(26)} ${plan['Execution Time'].toFixed(1).padStart(7)} ms${seq.length ? `  sequential: ${[...new Set(seq)].join(', ')}` : ''}`)
  // The app never reads picks or matches without a filter; the rule then runs once per row in the table.
  const max = name.includes('no filter') ? 1000 : 100
  check(`explain: ${name} under ${max} ms`, plan['Execution Time'] < max, `${plan['Execution Time'].toFixed(1)} ms`)
}
await finish(`load-${level}-${LOOKUP}`)

// Part 3: what a guest, a signed-in stranger, a coach and the host can read, write, call and join in private rooms.
//   node access.mjs     (on the seeded database, any migration level; nothing it writes as a stranger is kept)
import { anonClient, signedClient, check, note, sql, one, rows, finish } from './lib.mjs'

const applied = (await rows(`SELECT name FROM _migrations`)).map(r => r.name.slice(0, 3)).sort(), has = n => applied.includes(n), level = applied.at(-1)
note(`database at ${level}`)
const STRANGER = 'seed_outsider_x'

// ---- Three private rooms from the seed, one with a league, one knockout, one auction that is running
const room = where => one(`SELECT d.id, d.room_code code, d.host_id host, l.id league, l.league_type FROM drafts d LEFT JOIN leagues l ON l.draft_id = d.id
  WHERE d.host_id LIKE 'seed%' AND d.deleted_at IS NULL AND ${where} ORDER BY (SELECT count(*) FROM trades x WHERE x.league_id = l.id) DESC, (SELECT count(*) FROM match_pokemon_kos k JOIN matches m ON m.id = k.match_id WHERE m.league_id = l.id) DESC, d.id LIMIT 1`)
const worlds = { league: await room(`l.id IS NOT NULL AND l.league_type <> 'knockout'`), knockout: await room(`l.league_type = 'knockout' AND EXISTS (SELECT 1 FROM matches m WHERE m.league_id = l.id)`),
  auction: await room(`d.status = 'active' AND EXISTS (SELECT 1 FROM auctions a WHERE a.draft_id = d.id AND a.status = 'active')`), snake: await room(`d.status = 'active' AND NOT EXISTS (SELECT 1 FROM auctions a WHERE a.draft_id = d.id)`) }
const all = Object.values(worlds)
await sql(`UPDATE drafts SET is_public = false WHERE id IN (${all.map(w => `'${w.id}'`)})`)
for (const w of all) {
  w.coach = (await one(`SELECT owner_id o FROM teams WHERE draft_id = '${w.id}' AND owner_id <> '${w.host}' AND owner_id IS NOT NULL LIMIT 1`)).o
  w.team = (await one(`SELECT id FROM teams WHERE draft_id = '${w.id}' AND owner_id = '${w.coach}'`)).id
  w.match = (await one(`SELECT id FROM matches WHERE league_id = '${w.league}' ORDER BY (SELECT count(*) FROM match_pokemon_kos k WHERE k.match_id = matches.id) DESC LIMIT 1`.replace(`'null'`, 'NULL')))?.id
  // Most RPCs look at the state before the caller: an open match and a running lot make them reach the check of who is asking.
  w.open = (await one(`SELECT id FROM matches WHERE league_id = '${w.league}' AND status = 'scheduled' LIMIT 1`.replace(`'null'`, 'NULL')))?.id
  await sql(`UPDATE auctions SET auction_end = now() + interval '1 hour' WHERE draft_id = '${w.id}' AND status = 'active'`)
  w.auction = (await one(`SELECT id FROM auctions WHERE draft_id = '${w.id}' ORDER BY status LIMIT 1`))?.id
  w.trade = (await one(`SELECT id FROM trades WHERE league_id = '${w.league}' ORDER BY status DESC LIMIT 1`.replace(`'null'`, 'NULL')))?.id
  w.pick = (await one(`SELECT id FROM picks WHERE draft_id = '${w.id}' LIMIT 1`))?.id
}

// ---- Every table and view, and the way its rows belong to a room
const cols = await rows(`SELECT table_name t, column_name c, data_type d, is_nullable = 'NO' AND column_default IS NULL AND is_generated = 'NEVER' need, udt_name u FROM information_schema.columns WHERE table_schema = 'public'`)
const kinds = await rows(`SELECT relname t, relkind k FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'v')`)
const ids = all.map(w => `'${w.id}'`).join()
const via = { draft_id: `IN (${ids})`, league_id: `IN (SELECT id FROM leagues WHERE draft_id IN (${ids}))`, match_id: `IN (SELECT m.id FROM matches m JOIN leagues l ON l.id = m.league_id WHERE l.draft_id IN (${ids}))`,
  trade_id: `IN (SELECT x.id FROM trades x JOIN leagues l ON l.id = x.league_id WHERE l.draft_id IN (${ids}))`, auction_id: `IN (SELECT id FROM auctions WHERE draft_id IN (${ids}))`,
  draft_result_id: `IN (SELECT id FROM draft_results WHERE draft_id IN (${ids}))`, participant_id: `IN (SELECT id FROM participants WHERE draft_id IN (${ids}))` }
const columnOf = t => t === 'drafts' ? 'id' : t === 'match_score_tally' ? 'match_id' : Object.keys(via).find(c => cols.some(x => x.t === t && x.c === c))
const scope = t => `${columnOf(t)} ${t === 'drafts' ? via.draft_id : via[columnOf(t)]}`
const unscoped = kinds.filter(k => !columnOf(k.t)).map(k => k.t)
/** A table without a row in these rooms would prove nothing: put one in. Replica role: no triggers, no foreign keys. */
const L = worlds.league, parent = { draft_id: L.id, league_id: L.league, match_id: L.match, trade_id: L.trade, auction_id: worlds.auction.auction, team_id: L.team, pick_id: L.pick, user_id: L.coach }
const fill = { uuid: () => `gen_random_uuid()`, text: () => `'x'`, varchar: () => `'x'`, int4: () => 1, int8: () => 1, numeric: () => 1, bool: () => true, jsonb: () => `'{}'`, timestamptz: () => `now()`, _uuid: () => `'{}'`, _text: () => `'{}'` }
const special = { chat_messages: { message: `'hello'`, message_type: `'text'` }, draft_actions: { action_type: `'pick'` }, weekly_highlights: { type: `'upset'` } }
const untested = []
for (const { t } of kinds.filter(k => k.k === 'r' && columnOf(k.t))) {
  if ((await one(`SELECT count(*)::int n FROM ${t} WHERE ${scope(t)}`)).n) continue
  const key = columnOf(t), mine = cols.filter(x => x.t === t && (x.need || x.c === key))
  const value = x => special[t]?.[x.c] ?? (x.c === 'draft_result_id' ? `(SELECT id FROM draft_results WHERE draft_id = '${L.id}' LIMIT 1)` : x.c === 'participant_id' ? `(SELECT id FROM participants WHERE draft_id = '${L.id}' AND user_id = '${L.coach}' LIMIT 1)`
    : x.c === 'wishlist_id' ? `(SELECT id FROM wishlists WHERE draft_id = '${L.id}' LIMIT 1)` : parent[x.c] ? `'${parent[x.c]}'` : (fill[x.u]?.() ?? 'NULL'))
  await sql(`BEGIN; SET LOCAL session_replication_role = replica; INSERT INTO ${t} (${mine.map(x => x.c)}) VALUES (${mine.map(value)}); COMMIT;`).catch(e => untested.push(`${t} (${e.message.split('\n')[0]})`))
}

// ---- Reads, through PostgREST
const actors = { guest: anonClient(), stranger: signedClient(STRANGER), coach: signedClient(L.coach), host: signedClient(L.host) }
const members = Object.entries(worlds).map(([name, w]) => ({ name, w, coach: signedClient(w.coach), host: signedClient(w.host) }))
// Not everything is for every member: these are somebody's own, or for the server only.
const OWN = { _: '', wishlist_items: 'own queue', wishlists: 'own queue', waiver_claims: 'own claims until processed', auto_draft_opt_ins: 'own', pokemon_match_results: 'server only', pokemon_match_results_old: 'server only', draft_push_turns: 'server only', bids: 'server only', chat_rate_events: 'server only', discord_settings: 'server only',
  draft_passwords: 'server only', user_draft_summary: 'own', push_subscriptions: 'own' }
const count = async (db, t, filter) => { let q = db.from(t).select(t === 'match_score_tally' ? 'match_id' : columnOf(t), { count: 'exact', head: false }).limit(1); q = filter(q); const { count: n, error } = await q; return error ? (/permission denied/.test(error.message) ? 'denied' : `error ${error.message}`) : n }
const keys = {}
for (const c of Object.keys(via)) keys[c] = (await rows(`SELECT id FROM (SELECT id FROM ${{ draft_id: 'drafts', league_id: 'leagues', match_id: 'matches', trade_id: 'trades', auction_id: 'auctions', draft_result_id: 'draft_results', participant_id: 'participants' }[c]}) x WHERE id ${via[c]}`)).map(r => r.id)
const filterOf = (t, list) => q => q.in(columnOf(t), (list ?? keys[t === 'drafts' ? 'draft_id' : columnOf(t)]).slice(0, 150))
const table = [], leaks = [], lost = []
await Promise.all(kinds.filter(k => columnOf(k.t)).map(async ({ t }) => {
  const list = keys[t === 'drafts' ? 'draft_id' : columnOf(t)].slice(0, 150)
  const total = (await one(`SELECT count(*)::int n FROM ${t} WHERE ${columnOf(t)} IN (${list.map(x => `'${x}'`)})`)).n
  const seen = Object.fromEntries(await Promise.all(Object.entries(actors).slice(0, 2).map(async ([a, db]) => [a, await count(db, t, filterOf(t))])))
  // A coach and a host of each room, each over their own room.
  const col = columnOf(t); let mine = 0; seen.coach = 0; seen.host = 0
  await Promise.all(members.map(async m => {
    const own = t === 'drafts' || col === 'draft_id' ? [m.w.id] : (await rows(`SELECT id FROM ${{ league_id: 'leagues', match_id: 'matches', trade_id: 'trades', auction_id: 'auctions', draft_result_id: 'draft_results', participant_id: 'participants' }[col]} WHERE id ${via[col].replace(`IN (${ids})`, `= '${m.w.id}'`)}`)).map(r => r.id)
    if (!own.length) return
    const n = (await one(`SELECT count(*)::int n FROM ${t} WHERE ${col} IN (${own.map(x => `'${x}'`)})`)).n
    mine += n
    for (const a of ['coach', 'host']) {
      const got = await count(m[a], t, filterOf(t, own)); if (typeof got !== 'number') { seen[a] = got; continue }
      seen[a] += got; if (!(t in OWN) && got !== n) lost.push(`${m.name} ${a} reads ${got} of ${n} ${t}`)
    }
  }))
  table.push([t, total, seen.guest, seen.stranger, mine, seen.coach, seen.host])
  if (!total) untested.push(`${t} (no rows)`)
  for (const a of ['guest', 'stranger']) if (seen[a] !== 0 && seen[a] !== 'denied') leaks.push(`${a} reads ${seen[a]} of ${total} ${t}`)
  if (!(t in OWN)) for (const a of ['coach', 'host']) if (typeof seen[a] !== 'number') lost.push(`${a}: ${t} ${seen[a]}`)
}))
console.log('        table                    rows  guest stranger |  members  coach   host')
for (const r of table.sort((a, b) => a[0] < b[0] ? -1 : 1)) note(`${r[0].padEnd(23)} ${String(r[1]).padStart(5)} ${String(r[2]).padStart(6)} ${String(r[3]).padStart(8)} | ${String(r[4]).padStart(8)} ${String(r[5]).padStart(6)} ${String(r[6]).padStart(6)}  ${OWN[r[0]] ?? ''}`)
if (has('068')) check('reads: a guest and a stranger get no row of four private rooms', !leaks.length, leaks.join('; ') || `${table.length} tables and views`)
else note(`before 068: ${leaks.length} leaks, e.g. ${leaks.slice(0, 6).join('; ')}`)
check('reads: a coach and the host keep every row the pages read', !lost.length, lost.join('; '))
note(`tables without a room: ${unscoped.join(', ')}`); if (untested.length) note(`not proven: ${untested.join('; ')}`)

// Tables that belong to a person, and public rooms
const everyone = async (t, db) => { const { data, error } = await db.from(t).select('*').limit(1000); return error ? error.code : data.length }
for (const t of ['push_subscriptions', 'private_game_notes', 'pb_rooms', '_migrations', 'pokemon_catalogue'].filter(t => kinds.some(k => k.t === t))) {
  const got = [await everyone(t, actors.guest), await everyone(t, actors.stranger)]
  check(`reads: ${t} is closed to others`, got.every(x => x === 0 || x === '42501'), got.join())
}
if (has('069')) {
  await sql(`UPDATE user_profiles SET email = 'private@example.test' WHERE user_id = '${L.coach}'`)
  for (const [a, db] of Object.entries(actors)) { const r = await db.from('user_profiles').select('user_id,email').eq('user_id', L.coach); if (!r.error) check(`reads: ${a} cannot read an email address`, false, r.data?.length) }
  const names = await actors.stranger.from('user_profiles').select('user_id,display_name').eq('user_id', L.coach)
  check('reads: display names stay readable, email and is_admin do not', names.data?.length === 1, names.error?.message)
  const me = await actors.coach.rpc('get_my_profile'), guest = await actors.guest.rpc('get_my_profile'), other = await actors.stranger.rpc('get_my_profile')
  const flat = x => JSON.stringify(x.data ?? x.error?.message)
  check('reads: get_my_profile gives each person their own', flat(me).includes('private@example.test') && !flat(guest).includes('@') && !flat(other).includes('private@'), `${flat(guest).slice(0, 80)} / ${flat(other).slice(0, 80)}`)
}
const open = await one(`SELECT d.id FROM drafts d WHERE is_public AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM picks p WHERE p.draft_id = d.id) LIMIT 1`)
const pub = await Promise.all(['drafts', 'teams', 'picks', 'participants'].map(t => actors.guest.from(t).select('id').eq(t === 'drafts' ? 'id' : 'draft_id', open.id)))
check('reads: a guest still spectates a public room', pub.every(r => r.data?.length), pub.map(r => r.error?.message ?? r.data.length).join())

// Custom pools: by member, by spectator of a public room, by stranger
const pools = await rows(`SELECT id FROM custom_formats WHERE NOT is_public ORDER BY id LIMIT 2`)
if (pools.length === 2) {
  await sql(`BEGIN; SET LOCAL session_replication_role = replica; UPDATE custom_formats SET created_by_user_id = 'someone' WHERE id IN ('${pools[0].id}', '${pools[1].id}');
    UPDATE drafts SET custom_format_id = NULL WHERE custom_format_id IN ('${pools[0].id}', '${pools[1].id}'); UPDATE drafts SET custom_format_id = '${pools[0].id}' WHERE id = '${L.id}'; UPDATE drafts SET custom_format_id = '${pools[1].id}' WHERE id = '${open.id}'; COMMIT;`)
  const sees = async (a, i) => (await actors[a].from('custom_formats').select('id,pokemon_pricing').eq('id', pools[i].id)).data?.length ?? 0
  const got = { 'guest, private room': await sees('guest', 0), 'stranger, private room': await sees('stranger', 0), 'coach, private room': await sees('coach', 0), 'host, private room': await sees('host', 0), 'guest, public room': await sees('guest', 1), 'stranger, public room': await sees('stranger', 1) }
  if (has('069')) check('custom pools: members and spectators of a public room read it, strangers do not', Object.values(got).join() === '0,0,1,1,1,1', JSON.stringify(got)); else note(`custom pools before 069: ${JSON.stringify(got)}`)
}

// ---- Writes and RPCs, as the role itself, each in a transaction that is undone
const as = id => id ? `SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', true);` : `SET LOCAL ROLE anon; SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);`
// These counters also hold what earlier transactions of the session have not reported yet, hence before and after.
const COUNTS = `(SELECT coalesce(json_object_agg(relname, n_tup_ins + n_tup_upd + n_tup_del), '{}')::text FROM pg_stat_xact_user_tables WHERE schemaname = 'public')`
/** Runs each call alone so that its error, its answer and the rows it wrote are all known. */
async function callAll(list) {
  const text = list.map(([name, id, q]) => `BEGIN; SET LOCAL statement_timeout = '5s'; SELECT set_config('probe.before', ${COUNTS}, true); ${as(id)}
DO $probe$ DECLARE r text; BEGIN ${q.startsWith('SELECT') ? `EXECUTE $q$SELECT left(json_agg(x)::text, 400) FROM (${q}) x$q$ INTO r;` : `EXECUTE $q$${q}$q$;`} PERFORM set_config('probe.answer', coalesce(r, 'null'), true);
EXCEPTION WHEN OTHERS THEN PERFORM set_config('probe.answer', 'ERROR ' || SQLERRM, true); END $probe$;
RESET ROLE; SELECT json_build_object('name', $n$${name}$n$, 'answer', current_setting('probe.answer'), 'wrote', (SELECT string_agg(a.key, ', ') FROM json_each_text(${COUNTS}::json) a LEFT JOIN json_each_text(current_setting('probe.before')::json) b USING (key) WHERE a.value::int <> coalesce(b.value, '0')::int)); ROLLBACK;`).join('\n')
  return (await sql(text)).split('\n').filter(l => l.startsWith('{"name"')).map(l => JSON.parse(l))
}
const writes = []
for (const { t } of kinds.filter(k => k.k === 'r' && columnOf(k.t))) {
  const c = cols.find(x => x.t === t && ['updated_at', 'created_at', 'notes', 'status'].includes(x.c))?.c ?? cols.find(x => x.t === t && x.c !== 'id').c
  for (const [who, id] of [['guest', null], ['stranger', STRANGER]]) {
    writes.push([`${who} UPDATE ${t}`, id, `UPDATE public.${t} SET ${c} = ${c} WHERE ${scope(t)}`], [`${who} DELETE ${t}`, id, `DELETE FROM public.${t} WHERE ${scope(t)}`])
  }
}
const w = (await callAll(writes)).filter(x => x.wrote)
check('writes: no UPDATE or DELETE by a guest or a stranger changes a row', !w.length, w.map(x => `${x.name}: ${x.wrote}`).join('; ') || `${writes.length} attempts`)

const fns = await rows(`SELECT p.oid::regprocedure::text f, p.proname n, p.proretset, has_function_privilege('anon', p.oid, 'execute') guest, has_function_privilege('authenticated', p.oid, 'execute') signed,
  coalesce((SELECT json_agg(json_build_object('n', p.proargnames[i], 't', format_type(p.proargtypes[i - 1], NULL), 'opt', i > p.pronargs - p.pronargdefaults) ORDER BY i) FROM generate_series(1, p.pronargs) i), '[]') args
  FROM pg_proc p WHERE pronamespace = 'public'::regnamespace AND prokind = 'f' AND prorettype <> 'trigger'::regtype`)
const argument = (a, w, caller) => {
  const n = a.n.replace(/^p_/, '')
  if (a.t === 'uuid') return `'${/draft/.test(n) ? w.id : /league/.test(n) ? w.league ?? w.id : /match/.test(n) ? w.open ?? w.match ?? w.id : /trade/.test(n) ? w.trade ?? w.id : /auction/.test(n) ? w.auction ?? w.id : /pick/.test(n) ? w.pick ?? w.id : w.team}'::uuid`
  if (/user_id|caller|approver|actor/.test(n)) return `'${caller}'`
  if (/^(text|character varying)$/.test(a.t)) return /pokemon_id/.test(n) ? `'1'` : /side/.test(n) ? `'home'` : /action/.test(n) ? `'set'` : /response/.test(n) ? `'accepted'` : /draft|room/.test(n) ? `'${w.id}'` : `'x'`
  if (a.t === 'boolean') return 'true'
  if (/int|numeric/.test(a.t)) return '1'
  if (/json/.test(a.t)) return `'{}'`
  if (/\[\]/.test(a.t)) return `'{}'`
  return 'NULL'
}
const calls = []
for (const f of fns) for (const [kind, w] of Object.entries(worlds)) for (const [who, id] of [['guest', null], ['stranger', STRANGER]]) {
  if (!f[who === 'guest' ? 'guest' : 'signed']) continue
  // As themselves, and with the host's id in the argument that names a user.
  for (const caller of f.args.some(a => /user_id|caller|approver|actor/.test(a.n)) ? [id ?? 'guest', w.host] : [id]) {
    calls.push([`${who} ${f.n} [${kind}${caller === w.host ? ', as the host' : ''}]`, id, `SELECT ${f.proretset ? '* FROM ' : ''}public.${f.n}(${f.args.map(a => `"${a.n}" => ${argument(a, w, caller)}::${a.t}`)})${f.proretset ? '' : ' AS r'}`])
  }
}
const answers = await callAll(calls)
check('rpc: every call was answered', answers.length === calls.length, `${answers.length} calls, ${new Set(calls.map(c => c[0].split(' ')[1])).size} functions`)
const acted = answers.filter(a => a.wrote)
check('rpc: no call by a guest or a stranger writes anything', !acted.length, [...new Set(acted.map(a => `${a.name}: ${a.wrote}`))].join('; '))
// Yes or no, or an id, about ids the caller must already know; nothing about a room itself. Reported, not failed.
const SMALL = /^stranger (is_league_commissioner|is_league_team|get_current_team_id|resolve_auction|increment_pokemon_match_stats)\b/
const HARMLESS = /^(guest|stranger) (clerk_user_id|whoami|get_my_profile|tally_match_score|league_moves_ready|profile_visibility|get_profile_visibility|my_draft_ids)\b/
const told = answers.filter(a => !a.answer.startsWith('ERROR') && !HARMLESS.test(a.name) && !/^\[?\{?"?r"?:? ?(false|null)|"r":(false|null)\}|^null$|"success" ?: ?false/.test(a.answer))
const small = told.filter(a => SMALL.test(a.name)), big = told.filter(a => !SMALL.test(a.name))
if (small.length) note(`small answers to a stranger who knows the ids: ${[...new Set(small.map(a => a.name.split(' ')[1]))].join(', ')}`)
if (has('068')) check('rpc: no call gives a guest or a stranger an answer about a private room', !big.length, [...new Set(big.map(a => `${a.name}: ${a.answer.slice(0, 120)}`))].join('; '))
else note(`answers before 068: ${[...new Set(told.map(a => `${a.name}: ${a.answer.slice(0, 80)}`))].join('; ')}`)
const broken = answers.filter(a => /does not exist|invalid input|violates|ambiguous|cannot/.test(a.answer))
if (broken.length) note(`calls that failed for a technical reason: ${[...new Set(broken.map(a => `${a.name.split(' [')[0]}: ${a.answer.slice(0, 110)}`))].join('; ')}`)
const why = {}; for (const a of answers) if (a.answer.startsWith('ERROR')) (why[a.name.split(' ')[1]] ??= new Set()).add(a.answer.slice(6, 90))
for (const [f, e] of Object.entries(why)) note(`  ${f}: ${[...e].join(' / ')}`)
const closed = fns.filter(f => !f.signed && !f.guest).map(f => f.n); note(`server only (no grant): ${closed.join(', ')}`)

// ---- Realtime topics
const A = worlds.auction
const topics = { [`draft:${A.id}`]: A, [`chat:${A.id}`]: A, [`auction-live:${A.id}`]: A, [`auction-updates:${A.id}`]: A, [`bid-history:${A.auction}`]: A, [`wishlist_${A.id}`]: A, [`ping:${A.code.toLowerCase()}`]: A,
  [`league-trades:${L.league}`]: L, [`league-roster-invalidate:${L.league}`]: L, [`match-kos:${L.match}`]: L, [`match-kos-detail:${L.match}`]: L }
const join = async (make, topic) => {
  const db = make(); await db.realtime.setAuth()
  const ch = db.channel(topic, { config: { private: true } })
  const state = await new Promise(r => { ch.subscribe(s => r(s)); setTimeout(() => r('TIMEOUT'), 8000) })
  await db.removeAllChannels(); return state === 'SUBSCRIBED' ? 'joins' : 'refused'
}
const joins = await Promise.all(Object.entries(topics).map(async ([topic, w]) => [topic, ...await Promise.all([anonClient, () => signedClient(STRANGER), () => signedClient(w.coach), () => signedClient(w.host)].map(m => join(m, topic)))]))
for (const [topic, ...s] of joins) note(`${topic.replace(/[:_].*/, m => m[0]).padEnd(26)} guest ${s[0]}, stranger ${s[1]}, coach ${s[2]}, host ${s[3]}`)
check('realtime: a guest and a stranger join no private topic', joins.every(j => j[1] === 'refused' && j[2] === 'refused'), joins.filter(j => j[1] === 'joins' || j[2] === 'joins').map(j => j[0]).join())
check('realtime: the coach and the host join every topic', joins.every(j => j[3] === 'joins' && j[4] === 'joins'), joins.filter(j => j[3] !== 'joins' || j[4] !== 'joins').map(j => j[0]).join())
await finish(`access-${level}`)

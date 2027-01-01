// Part 1: applies 066-075 to production-like data. For each: time, locks, effect on live traffic, rows kept,
// running it twice, and the documented rollback (executed in a transaction that is then undone).
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { CACHE, MIGRATIONS, check, note, sql, one, rows, service, anonClient, signedClient, sleep, finish, pct } from './lib.mjs'

const files = readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()
const text = f => readFileSync(join(MIGRATIONS, f), 'utf8')
/** Without the ledger row, whose rollback text may quote SQL. */
const code = f => text(f).split('INSERT INTO public._migrations')[0]
const only = process.argv.find(a => /^--only=/.test(a))?.slice(7).split(',')

// ---- Rollbacks, built from the files the rollback_sql column names ------------------------------
const pick = (from, pattern, what) => {
  const at = files.filter(f => f < from.before && (!from.file || f.startsWith(from.file)))
    .filter(f => pattern.test(code(f))).at(-1)
  if (!at) throw new Error(`rollback: ${what} is not in ${from.file ?? 'any earlier migration'}`)
  return code(at).match(new RegExp(pattern.source, 'gi')).at(-1)
}
const fn = (before, file, ...names) => names.map(n =>
  pick({ before, file }, new RegExp(`CREATE OR REPLACE FUNCTION\\s+(?:public\\.)?"?${n}"?\\s*\\([\\s\\S]*?AS\\s+(\\$\\w*\\$)[\\s\\S]*?\\1[^;]*;`, 'i'), n)).join('\n')
const policy = (before, file, ...list) => list.map(([p, t]) => `DROP POLICY IF EXISTS ${p} ON public.${t};\n` +
  pick({ before, file }, new RegExp(`CREATE POLICY\\s+"?${p}"?\\s+ON[^;]*;`, 'i'), p).replace(/'\s*;$/, ';')).join('\n') // one older file creates its policies inside EXECUTE '...'
const drop = list => list.split(/,\s*(?![^(]*\))/).map(f => `DROP FUNCTION public.${f};`).join('\n')

const M066 = '20261229120000', M067 = '20261231120000', M068 = '20261231130000', M069 = '20270101120000', M070 = '20270102120000', M071 = '20270103120000', M072 = '20270103130000', M073 = '20270103140000', M074 = '20270103150000', M075 = '20270104120000'
const OPEN = ['teams', 'participants', 'picks', 'pokemon_tiers', 'auctions', 'draft_results', 'spectator_events', 'leagues', 'league_teams', 'matches', 'standings', 'trades',
  'team_pokemon_status', 'weekly_summaries', 'weekly_highlights', 'match_games', 'match_pokemon_kos', 'trade_approvals', 'bids', 'draft_result_teams']
// Each list follows its rollback_sql text, in that order.
const rollback = {
  [M066]: () => [
    fn(M066, '20261029120000', 'resolve_draft_pick_rule'), fn(M066, '20261201120000', 'system_make_pick'),
    fn(M066, '20261124150100', 'respond_to_trade', 'cancel_trade', 'execute_trade'),
    policy(M066, '20261124150100', ['trades_insert', 'trades'], ['trade_approvals_insert', 'trade_approvals']),
    policy(M066, '20260510184131', ['trades_delete_proposer_or_commish', 'trades'], ['waiver_claims_select_in_league', 'waiver_claims'], ['waiver_claims_delete_owner', 'waiver_claims']),
    fn(M066, '20260824120000', 'approve_trade'),
    policy(M066, '20261124151000', ['waiver_claims_insert_owner', 'waiver_claims']),
    fn(M066, '20261124150200', 'process_waiver_claim'),
    ...written('066'),
  ],
  [M067]: () => [
    'DROP TRIGGER drafts_freeze_live_lot ON public.drafts;', drop('drafts_freeze_live_lot(), host_skip_nomination(uuid, integer)'),
    fn(M067, '20261124150000', 'place_bid', 'resolve_auction', 'auction_team_can_acquire', 'auction_advance_after_lot'), fn(M067, null, 'extend_auction'),
    fn(M067, M066, 'execute_trade'), fn(M067, '20260823120000', 'submit_team_sheet'), fn(M067, '20261221141216', 'delete_user_data'), fn(M067, '20261124150500', 'join_draft_atomic'),
    drop('auction_team_can_acquire(uuid, integer, integer), auction_min_price(uuid)'),
    // Not the CREATE POLICY in the oldest file: a later loop (20260510151249) tightened these three, and only that version is the state before 067.
    ...['match_pokemon_kos', 'team_pokemon_status', 'spectator_events'].map(t => `DROP POLICY ${t}_insert ON public.${t}; CREATE POLICY ${t}_insert ON public.${t} FOR INSERT WITH CHECK (public.clerk_user_id() IS NOT NULL);`),
    'REVOKE EXECUTE ON FUNCTION public.auction_team_can_acquire(uuid, integer) FROM PUBLIC, anon, authenticated;',
    policy(M067, null, ['match_games_insert_participant', 'match_games'], ['match_games_update_participant', 'match_games'], ['match_games_delete_participant', 'match_games']),
    drop('is_league_manager(uuid)'), 'ALTER TABLE public.auctions DROP COLUMN paused_at;',
  ],
  [M068]: () => [
    ...OPEN.map(t => `DROP POLICY ${t}_select ON public.${t}; CREATE POLICY ${t}_select ON public.${t} FOR SELECT USING (true);`),
    'DROP POLICY drafts_select_member ON public.drafts;', drop('can_view_draft(uuid)'),
  ],
  [M069]: () => [
    'GRANT SELECT ON public.user_profiles TO anon, authenticated;',
    'DROP POLICY custom_formats_select ON public.custom_formats; CREATE POLICY custom_formats_select ON public.custom_formats FOR SELECT USING (true);',
    'DROP POLICY custom_formats_insert ON public.custom_formats; CREATE POLICY custom_formats_insert ON public.custom_formats FOR INSERT WITH CHECK (public.clerk_user_id() IS NOT NULL);',
    'UPDATE participants SET auto_draft = true WHERE id IN (SELECT participant_id FROM auto_draft_opt_ins);',
    fn(M069, '20261201120000', 'set_auto_draft'), 'DROP TABLE auto_draft_opt_ins;',
    fn(M069, '20261227120000', 'confirm_match_side', 'approve_match_result'), fn(M069, null, 'submit_match_side'),
    policy(M069, null, ['match_pokemon_kos_update_participant', 'match_pokemon_kos'], ['match_pokemon_kos_delete_participant', 'match_pokemon_kos'],
      ['team_pokemon_status_update_member', 'team_pokemon_status'], ['league_teams_update_commish', 'league_teams'], ['matches_delete_commish_only', 'matches']),
    ...['league_id_fkey', 'team_id_fkey'].map(k => `ALTER TABLE public.waiver_claims DROP CONSTRAINT waiver_claims_${k}, ADD CONSTRAINT waiver_claims_${k} FOREIGN KEY (${k.replace('_fkey', '')}) REFERENCES public.${k.split('_')[0]}s(id);`),
    'DROP TRIGGER picks_keep_dropped_history ON public.picks; DROP TRIGGER drafts_clear_dropped_picks ON public.drafts;',
    'DROP POLICY dropped_picks_select ON public.dropped_picks; CREATE POLICY dropped_picks_select ON public.dropped_picks FOR SELECT USING (true);',
  ],
  // Word for word: this rollback_sql is runnable as it stands.
  [M070]: () => [text(files.find(f => f.startsWith(M070))).match(/'(GRANT INSERT, UPDATE, DELETE[^']*)'/)[1]],
  [M071]: () => [
    'DROP POLICY user_profiles_select_member ON public.user_profiles; DROP POLICY user_profiles_select ON public.user_profiles; CREATE POLICY user_profiles_select ON public.user_profiles FOR SELECT USING (true);',
    pick({ before: M071, file: '20260324114032' }, /CREATE VIEW user_league_history AS[^;]*;/i, 'user_league_history').replace(/^CREATE VIEW user_league_history AS/i, 'CREATE OR REPLACE VIEW public.user_league_history WITH (security_invoker = on) AS'),
    drop('set_profile_visibility(text), get_profile_visibility(), my_draft_mates(), profile_visibility(jsonb)'),
  ],
  [M072]: () => [
    'DROP TRIGGER matches_record_pokemon ON public.matches; DROP FUNCTION public.matches_record_pokemon(); DROP TABLE public.pokemon_match_results, public.pokemon_match_results_old; DROP FUNCTION public.pokemon_match_results_apply();',
    fn(M072, '20261130220200', 'increment_pokemon_match_stats'),
    'DROP POLICY team_pokemon_status_update_recorder ON public.team_pokemon_status; DROP TRIGGER team_pokemon_status_client_columns ON public.team_pokemon_status; DROP FUNCTION public.team_pokemon_status_client_columns();',
  ],
  [M073]: () => [drop('hit_rate_limit(text, integer, integer)'), 'DROP TABLE public.rate_limit_hits;'],
  // Word for word, as 070.
  [M075]: () => [
    ...['teams', 'participants', 'picks', 'pokemon_tiers', 'auctions', 'draft_results', 'spectator_events', 'leagues', 'dropped_picks'].map(t => `ALTER POLICY ${t}_select ON public.${t} USING (public.can_view_draft(draft_id));`),
    'DROP FUNCTION public.my_draft_ids(); DROP INDEX public.idx_leagues_commissioner;',
  ],
  [M074]: () => [text(files.find(f => f.startsWith(M074))).match(/'(DROP TRIGGER drafts_clear_push_turns[^']*)'/)[1]],
}
/** The DROP and ALTER statements that rollback_sql spells out. */
const written = name => (texts[name].match(/(DROP TRIGGER|DROP FUNCTION|DROP TABLE|ALTER TABLE)[^;]*;/g) ?? [])
  .map(s => s.startsWith('DROP FUNCTION') ? drop(s.slice(14, -1)) : s)
const texts = Object.fromEntries([['066', M066]].map(([n, id]) => [n, text(files.find(f => f.startsWith(id))).split('INSERT INTO public._migrations').at(-1)]))
// Left behind on purpose, or harmless, according to the rollback texts.
const stays = { '066': [/is_league_commissioner/], '067': [], '068': [], '069': [/dropped_/, /can_view_custom_format/, /get_my_profile/, /submitted_series/, /dropped_pick|dropped_scorer/, /^grant user_profiles/, /idx_drafts_custom_format/], '070': [], '071': [], '072': [], '073': [], '074': [], '075': [] }

// ---- Snapshots ----------------------------------------------------------------------------------
const CATALOG = `SELECT json_object_agg(k, v ORDER BY k) FROM (
  SELECT 'function ' || p.oid::regprocedure AS k, md5(pg_get_functiondef(p.oid)) || ' ' || coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(p.proacl) a), '') AS v
    FROM pg_proc p WHERE pronamespace = 'public'::regnamespace AND prokind = 'f'
  UNION ALL SELECT 'policy ' || tablename || '.' || policyname, concat_ws('|', cmd, array(SELECT unnest(roles) ORDER BY 1)::text, qual, with_check) FROM pg_policies WHERE schemaname = 'public'
  UNION ALL SELECT 'trigger ' || tgrelid::regclass || '.' || tgname, pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal AND tgrelid::regclass::text !~ '\\.'
  UNION ALL SELECT 'column ' || table_name || '.' || column_name, data_type || is_nullable || coalesce(column_default, '') FROM information_schema.columns WHERE table_schema = 'public'
  UNION ALL SELECT 'table ' || relname, relrowsecurity || ' ' || coalesce((SELECT string_agg(a::text, ',' ORDER BY a::text) FROM unnest(relacl) a), '') FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
  UNION ALL SELECT 'constraint ' || conrelid::regclass || '.' || conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'public'::regnamespace
  UNION ALL SELECT 'index ' || indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'
  UNION ALL SELECT 'grant ' || attrelid::regclass || '.' || attname, attacl::text FROM pg_attribute WHERE attacl IS NOT NULL AND attrelid::regclass::text !~ '\\.'
) x;`
const catalog = async () => JSON.parse(await sql(CATALOG))
const changed = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => a[k] !== b[k])
/** Row count and a hash of every row, per table, over the columns the table had at `columns` time. */
const columnsNow = async () => Object.fromEntries((await rows(`SELECT table_name t, string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position) c
  FROM information_schema.columns JOIN pg_tables ON schemaname = 'public' AND tablename = table_name WHERE table_schema = 'public' GROUP BY 1`)).map(r => [r.t, r.c]))
const data = async columns => Object.fromEntries((await sql(Object.entries(columns).filter(([t]) => t !== '_migrations').map(([t, c]) =>
  `SELECT '${t}', count(*) || ' ' || coalesce(md5(string_agg(h, '' ORDER BY h)), '') FROM (SELECT md5(ROW(${c})::text) h FROM public.${t}) x;`).join('\n'))).split('\n').map(l => l.split('|')))

// ---- Live traffic while a migration runs --------------------------------------------------------
async function traffic(work) {
  const times = [], errors = []; let stop = false
  const reader = anonClient(), coach = signedClient('seed_user_10')
  const team = (await one(`SELECT id FROM teams LIMIT 1`)).id
  const calls = [
    () => reader.from('drafts').select('id,name,teams(id,name)').eq('is_public', true).limit(20),
    () => coach.from('picks').select('*').limit(50),
    () => coach.from('trades').select('id,status').limit(50),
    () => service.from('teams').update({ updated_at: new Date().toISOString() }).eq('id', team),
    () => service.from('auctions').select('id,status').eq('status', 'active'),
  ]
  const loops = calls.map(async call => { while (!stop) { const t = performance.now(); const { error } = await call(); times.push(performance.now() - t); if (error) errors.push(error.message); await sleep(5) } })
  await sleep(300)
  const result = await work()
  await sleep(300); stop = true; await Promise.all(loops)
  return { result, slowest: Math.round(Math.max(...times)), p50: pct(times, 0.5), calls: times.length, errors }
}

const saved = name => join(CACHE, `catalog-before-${name}.json`) // kept for the rollback, which may run in a later process
for (const id of [M066, M067, M068, M069, M070, M071, M072, M073, M074, M075]) {
  const file = files.find(f => f.startsWith(id))
  const name = { [M066]: '066', [M067]: '067', [M068]: '068', [M069]: '069', [M070]: '070', [M071]: '071', [M072]: '072', [M073]: '073', [M074]: '074', [M075]: '075' }[id]
  if (only && !only.includes(name)) continue
  if (!file) { check(`${name} is present`, false); continue }
  if (await one(`SELECT 1 x FROM _migrations WHERE name LIKE '${name}%'`)) { note(`${name} is already applied, skipped`); continue }
  let held // a draft paused in the middle of a lot while 067 goes in
  if (name === '067') {
    held = await one(`SELECT a.id, a.draft_id d FROM auctions a JOIN drafts d ON d.id = a.draft_id WHERE a.status = 'active' AND d.status = 'active' LIMIT 1`)
    await sql(`UPDATE auctions SET auction_end = now() + interval '40 seconds' WHERE id = '${held.id}'; UPDATE drafts SET status = 'paused' WHERE id = '${held.d}'`)
  }
  const columns = await columnsNow()
  const [beforeData, beforeCatalog] = [await data(columns), await catalog()]

  const LOCKS = `SELECT coalesce(string_agg(mode || ': ' || tables, E'\\n'), 'none') FROM (SELECT mode, string_agg(DISTINCT relation::regclass::text, ', ') tables FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
    WHERE pid = pg_backend_pid() AND c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace AND mode IN ('AccessExclusiveLock','ExclusiveLock','ShareRowExclusiveLock','ShareLock','RowExclusiveLock') GROUP BY 1) x;`
  // A free agency claim under way takes its rows in this order; a migration that waits for one while it holds another can deadlock.
  const claim = name === '069' && sql(`BEGIN; SELECT 1 FROM drafts LIMIT 1 FOR UPDATE; SELECT 1 FROM teams LIMIT 1 FOR UPDATE; SELECT pg_sleep(1); SELECT 1 FROM leagues LIMIT 1; SELECT 1 FROM waiver_claims LIMIT 1 FOR UPDATE; SELECT 1 FROM picks LIMIT 1 FOR UPDATE; SELECT 1 FROM match_pokemon_kos LIMIT 1 FOR UPDATE; SELECT 1 FROM team_pokemon_status LIMIT 1 FOR UPDATE; COMMIT;`).then(() => '', e => e.message)
  // And a request that takes them the other way round.
  const page = name === '069' && sql(`BEGIN; SELECT 1 FROM picks LIMIT 1; SELECT 1 FROM matches LIMIT 1; SELECT pg_sleep(1.5); SELECT 1 FROM teams LIMIT 1; SELECT 1 FROM drafts LIMIT 1; COMMIT;`).then(() => '', e => e.message)
  const live = await traffic(async () => {
    const out = await sql(`\\set QUIET on\nBEGIN;\nSELECT 'T0 ' || extract(epoch from clock_timestamp());\n${text(file)}\nSELECT 'T1 ' || extract(epoch from clock_timestamp());\n${LOCKS}\nCOMMIT;\nNOTIFY pgrst, 'reload schema';`)
    const [a, b] = ['T0 ', 'T1 '].map(k => Number(out.split('\n').find(l => l.startsWith(k)).slice(3)))
    return { ms: Math.round((b - a) * 1000), locks: out.slice(out.indexOf('T1 ')).split('\n').slice(1) }
  })
  if (claim) check('069 waits for a free agency claim under way', !(await claim), await claim)
  if (page) check('069 does not deadlock with a request that locks the other way round', !(await page), await page)
  check(`${name} applies in one transaction`, true, `${live.result.ms} ms`)
  for (const l of live.result.locks) note(l)
  check(`${name} does not disturb live traffic`, live.slowest < 2000 && !live.errors.length, `${live.calls} calls, p50 ${live.p50} ms, slowest ${live.slowest} ms, errors ${live.errors.length} ${live.errors[0] ?? ''}`)

  const afterData = await data(columns)
  // `teams` changes because the traffic above touches updated_at; 069 clears participants.auto_draft on purpose.
  const moved = changed(beforeData, afterData).filter(t => t !== 'teams')
  const counts = Object.keys(beforeData).filter(t => beforeData[t].split(' ')[0] !== afterData[t]?.split(' ')[0])
  check(`${name} loses no row`, !counts.length, counts.join(', '))
  check(`${name} changes no existing value`, !moved.filter(t => !(name === '069' && t === 'participants')).length, moved.join(', '))

  const [d1, c1] = [await data(columns), await catalog()]
  await sql(`BEGIN;\n${text(file)}\nCOMMIT;`)
  const [d2, c2] = [await data(columns), await catalog()]
  check(`${name} can run twice`, !changed(d1, d2).length && !changed(c1, c2).length, [...changed(d1, d2), ...changed(c1, c2)].join(', '))

  if (held) {
    await sql(`UPDATE drafts SET status = 'active' WHERE id = '${held.d}'`)
    const { left } = await one(`SELECT extract(epoch FROM auction_end - now())::float AS left FROM auctions WHERE id = '${held.id}'`)
    check('067: a lot paused before the migration has its time back after it', Math.abs(left - 40) < 1, `${left.toFixed(1)} of 40 s`)
  }
  writeFileSync(saved(name), JSON.stringify(beforeCatalog))
}

// ---- Rollback, last one first, in one transaction that is undone -------------------------------
const NAMES = ['066', '067', '068', '069', '070', '071', '072', '073', '074', '075']
if (await one(`SELECT 1 x FROM _migrations WHERE name LIKE '075%'`) && NAMES.every(n => existsSync(saved(n)))) {
  const before = Object.fromEntries(NAMES.map(n => [n, JSON.parse(readFileSync(saved(n), 'utf8'))]))
  const result = await sql(['BEGIN;', 'SET LOCAL client_min_messages = error;',
    ...[M075, M074, M073, M072, M071, M070, M069, M068, M067, M066].flatMap(id => [...rollback[id](), `SELECT 'CATALOG';`, CATALOG]), 'ROLLBACK;'].join('\n')).catch(e => e)
  check('the documented rollbacks run, 075 to 066', !(result instanceof Error), result.message ?? '')
  if (!(result instanceof Error)) result.split('CATALOG\n').slice(1).forEach((json, i) => {
    const name = ['075', '074', '073', '072', '071', '070', '069', '068', '067', '066'][i]
    const left = changed(before[name], JSON.parse(json)).filter(k => !['075', '074', '073', '072', '071', '070', '069', '068', '067', '066'].slice(0, i + 1).some(n => stays[n].some(s => s.test(k))))
    check(`${name} rollback restores the schema`, !left.length, left.map(k => `${k}: was ${before[name][k]}, now ${JSON.parse(json)[k]}`).join('; ').slice(0, 1800))
  })
}
await finish(`upgrade${only ? `-${only}` : ''}`)

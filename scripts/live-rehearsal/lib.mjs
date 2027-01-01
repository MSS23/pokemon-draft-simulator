// Shared plumbing of the live rehearsal: local-only guards, one Supabase client and one copy of the app per player, SQL, checks.
import { createHmac, randomUUID } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createClient } from '@supabase/supabase-js'

export const ROOT = resolve(import.meta.dirname, '..', '..')
export const STACK = join(tmpdir(), 'draft-rehearsal') // outside the repo; its own project id, ports and volume
export const PROJECT = 'draft-rehearsal'
export const API = 'http://127.0.0.1:56421'
export const DB = `supabase_db_${PROJECT}`
export const CACHE = join(ROOT, 'node_modules', '.cache', 'live-rehearsal')
export const MIGRATIONS = join(ROOT, 'supabase', 'migrations')

// ---- Nothing may leave this computer ------------------------------------------------------------
const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]'])
const assertLocal = url => {
  const host = new URL(String(url?.url ?? url)).hostname
  if (!LOCAL.has(host)) throw new Error(`live-rehearsal refuses a request to ${host}: local only`)
}
const realFetch = globalThis.fetch
export const localFetch = async (url, init) => { assertLocal(url); return realFetch(url, init) }
globalThis.fetch = localFetch
const RealWebSocket = globalThis.WebSocket
globalThis.WebSocket = class extends RealWebSocket { constructor(url, p) { assertLocal(url); super(url, p) } }

// ---- Keys: the Supabase CLI's public local defaults ---------------------------------------------
const SECRET = 'super-secret-jwt-token-with-at-least-32-characters-long'
const b64 = v => Buffer.from(JSON.stringify(v)).toString('base64url')
export const sign = claims => {
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(claims)}`
  return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`
}
const now = () => Math.floor(Date.now() / 1000)
export const ANON = sign({ iss: 'supabase-demo', role: 'anon', exp: 1983812996 })
export const SERVICE = sign({ iss: 'supabase-demo', role: 'service_role', exp: 1983812996 })
export const tokenFor = (sub, seconds = 3600) => sign({ sub, role: 'authenticated', aud: 'authenticated', iat: now(), exp: now() + seconds })

Object.assign(process.env, {
  NEXT_PUBLIC_SUPABASE_URL: API, NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE,
  NEXT_PUBLIC_SITE_URL: 'http://localhost:3000', CRON_SECRET: 'local', NODE_ENV: 'production', // structured log lines, with the reason
})

// ---- SQL as postgres, through the container -----------------------------------------------------
export function sql(text, db = 'postgres') {
  return new Promise((ok, fail) => {
    const p = spawn('docker', ['exec', '-i', DB, 'psql', '-U', 'postgres', '-d', db, '-XqAt', '-v', 'ON_ERROR_STOP=1'])
    let out = '', err = ''
    p.stdout.on('data', d => { out += d }); p.stderr.on('data', d => { err += d })
    p.on('close', code => code ? fail(new Error(err.trim().slice(0, 1500))) : ok(out.trim()))
    p.stdin.end(text)
  })
}
// Reads share one open psql: a new `docker exec` costs about 150 ms each time.
let shell, queue = Promise.resolve(), serial = 0
function ask(text) {
  if (!shell) {
    shell = spawn('docker', ['exec', '-i', DB, 'psql', '-U', 'postgres', '-d', 'postgres', '-XqAt'])
    shell.out = ''; shell.err = ''
    shell.stdout.on('data', d => { shell.out += d; shell.wake?.() }); shell.stderr.on('data', d => { shell.err += d })
    shell.on('close', () => { shell.gone = true; shell.wake?.() })
  }
  const mark = `--done-${++serial}--`, p = shell
  p.out = ''; p.err = ''
  p.stdin.write(`${text};\n\\echo ${mark}\n`)
  return new Promise((ok, fail) => {
    p.wake = () => {
      if (p.gone) { shell = undefined; return fail(new Error(p.err || 'psql ended')) }
      const at = p.out.indexOf(mark)
      if (at < 0) return
      const body = p.out.slice(0, at).trim()
      if (body) ok(body); else setTimeout(() => fail(new Error(p.err.trim() || 'no answer')), 50)
    }
  })
}
export const rows = query => {
  const answer = queue.then(() => ask(`SELECT coalesce(json_agg(q), '[]') FROM (${query}) q`)).then(JSON.parse)
  queue = answer.catch(() => {})
  return answer
}
export const one = async query => (await rows(query))[0]
/** The two PokeAPI answers a nomination asks for, from the app's own static files. */
let dex
function pokeapi(url) {
  dex ??= readdirSync(join(ROOT, 'public', 'data')).filter(f => /^pokemon_(index|forms)_/.test(f))
    .flatMap(f => Object.values(JSON.parse(readFileSync(join(ROOT, 'public', 'data', f), 'utf8'))))
  const [, kind, id] = url.match(/\/(pokemon|pokemon-species)\/([^/?]+)\/?$/) ?? []
  const m = dex.find(x => String(x.pokeapiId ?? x.nationalDex) === id)
  if (!m) return new Response('Not Found', { status: 404 })
  if (kind === 'pokemon-species') return Response.json({ generation: { name: 'generation-ix' }, is_legendary: m.flags.isLegendary, is_mythical: m.flags.isMythical })
  const stat = { hp: 'hp', attack: 'attack', defense: 'defense', specialAttack: 'special-attack', specialDefense: 'special-defense', speed: 'speed' }
  return Response.json({ id: Number(id), name: m.name, species: { url: `https://pokeapi.co/api/v2/pokemon-species/${id}/` }, moves: [], sprites: {},
    types: m.types.map(name => ({ type: { name } })), abilities: m.abilities.map(name => ({ ability: { name } })),
    stats: Object.entries(stat).map(([k, name]) => ({ base_stat: m.stats[k], stat: { name } })) })
}

// ---- Clients and players ------------------------------------------------------------------------
const options = token => ({
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  ...(token && { accessToken: token }),
})
export const service = createClient(API, SERVICE, options())
export const anonClient = () => createClient(API, ANON, options())
export const signedClient = id => createClient(API, ANON, options(async () => tokenFor(id)))

const registry = globalThis.__rehearsal = new Map()
/**
 * A player: the app's own services and API handlers, signed in as `id`, in a module instance nobody else shares
 * (like one browser). `build` 'old' is the code on origin/main, which production runs.
 */
export async function player(id, build = 'new') {
  const key = randomUUID()
  const me = { id, db: signedClient(id), token: () => tokenFor(id) }
  me.fetch = async (url, init) => {
    if (String(url).startsWith('https://pokeapi.co/')) { me.pokeapi = (me.pokeapi ?? 0) + 1; if (me.pokeapiDown) throw new TypeError('fetch failed'); return pokeapi(String(url)) }
    if (typeof url !== 'string' || !url.startsWith('/')) return localFetch(url, init)
    if (url.startsWith('/data/')) return new Response(readFileSync(join(ROOT, 'public', url)))
    const answer = await me.app.route(url, init)
    if (!answer) throw new Error(`No handler for ${url}`)
    return answer
  }
  registry.set(key, me)
  me.app = await import(`${pathToFileURL(await bundle(build)).href}?p=${key}`)
  /** An API call as this player: the JSON body, or an error with the route's own message. */
  me.api = async (url, body, method = 'POST') => {
    const r = await me.fetch(url, { method, ...(body && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) })
    const json = await r.json().catch(() => null)
    if (!r.ok) throw Object.assign(new Error(json?.error ?? `HTTP ${r.status}`), { status: r.status })
    return json
  }
  return me
}
export const players = (ids, build) => Promise.all(ids.map(id => player(id, build)))

/** What production runs: origin/main, or REHEARSAL_OLD=<commit> when a commit from dev is live. */
export const OLD_REF = process.env.REHEARSAL_OLD ?? 'origin/main'
const built = new Map()
function bundle(which) {
  if (!built.has(which)) built.set(which, build(which))
  return built.get(which)
}
/** Bundles the app's services with two modules replaced: the Supabase browser client and Clerk. */
async function build(which) {
  const { build: esbuild } = await import('esbuild')
  mkdirSync(CACHE, { recursive: true })
  let src = join(ROOT, 'src')
  if (which === 'old') {
    const dir = join(CACHE, `old-${process.pid}`)
    mkdirSync(dir, { recursive: true })
    const tar = execFileSync('git', ['archive', '--format=tar', OLD_REF, 'src'], { cwd: ROOT, maxBuffer: 1 << 30 })
    execFileSync('tar', ['-xf', '-'], { cwd: dir, input: tar })
    src = join(dir, 'src')
  }
  const lib = { picks: 'draft-picks-service', auctions: 'draft-auction-methods', life: 'draft-lifecycle-service', draft: 'draft-service',
    trades: 'trade-service', waivers: 'waiver-service', leagues: 'league-service', kos: 'match-ko-service', wish: 'wishlist-service',
    live: 'draft-realtime', tick: 'draft-tick', upkeep: 'league-upkeep', auto: 'auto-draft', knockout: 'knockout-service', sheets: 'teamsheet-service',
    admin: '../components/admin/draft-list', pause: 'auction-pause', rooms: 'room-create', stats: 'league-stats-service' }
  const api = { '/api/draft/create': 'draft/create', '/api/draft/join': 'draft/join', '/api/draft/:id/tick': 'draft/[id]/tick',
    '/api/draft/:id/prices': 'draft/[id]/prices', '/api/draft/:id': 'draft/[id]', '/api/tournament/create': 'tournament/create',
    '/api/tournament/start': 'tournament/start', '/api/tournament/report': 'tournament/report', '/api/time': 'time',
    '/api/user/export': 'user/export', '/api/cron/draft-tick': 'cron/draft-tick' }
  const has = f => existsSync(join(src, f))
  const libs = Object.entries(lib).filter(([, f]) => has(`lib/${f}.ts`))
  const routes = Object.entries(api).filter(([, f]) => has(`app/api/${f}/route.ts`))
  const entry = [
    ...libs.map(([n, f]) => `export * as ${n} from '@/lib/${f}'`),
    ...routes.map(([, f], i) => `import * as r${i} from '@/app/api/${f}/route'`),
    `import { NextRequest } from 'next/server'`,
    `const table = [${routes.map(([p], i) => `[${JSON.stringify(p)}, r${i}]`).join(',')}]`,
    `export async function route(url, init = {}) {
      const path = url.split('?')[0].split('/')
      for (const [pattern, mod] of table) {
        const want = pattern.split('/')
        if (want.length !== path.length || want.some((w, i) => w !== path[i] && w !== ':id')) continue
        const handler = mod[init.method ?? 'GET']
        if (handler) return handler(new NextRequest('http://localhost:3000' + url, init), { params: Promise.resolve({ id: path[want.indexOf(':id')] }) })
      }
    }`,
  ].join('\n')
  const shim = {
    supabase: `export const supabase = __P.db
      export async function prepareRealtimeAuth() { await supabase.realtime.setAuth(); return { token: __P.token(), signedIn: true } }
      export const isSupabaseConfigured = true; export const isSupabaseAvailable = () => true`,
    clerk: `export const auth = async () => ({ userId: __P.id, getToken: async () => __P.token() })
      export const currentUser = async () => ({ id: __P.id, username: __P.id })
      export const clerkClient = async () => { throw new Error('No Clerk in the rehearsal') }`,
  }
  const outfile = join(CACHE, `${which}-${process.pid}.mjs`)
  await esbuild({
    stdin: { contents: entry, resolveDir: src, loader: 'ts' }, outfile, bundle: true, format: 'esm', platform: 'node', logLevel: 'error',
    banner: { js: `const __P = globalThis.__rehearsal.get(new URL(import.meta.url).searchParams.get('p')); const fetch = (...a) => __P.fetch(...a);` },
    plugins: [{
      name: 'rehearsal',
      setup(b) {
        b.onResolve({ filter: /^@clerk\/nextjs/ }, () => ({ path: 'clerk', namespace: 'shim' }))
        b.onResolve({ filter: /^(@\/lib|\.|\.\.|\.\.\/lib)\/supabase$/ }, a => a.kind !== 'entry-point' ? { path: 'supabase', namespace: 'shim' } : undefined)
        b.onLoad({ filter: /.*/, namespace: 'shim' }, a => ({ contents: shim[a.path], loader: 'js' }))
        b.onResolve({ filter: /^@\// }, a => b.resolve('./' + a.path.slice(2), { resolveDir: src, kind: a.kind }))
        b.onResolve({ filter: /^next\/(server|navigation|headers|cache)$/ }, a => ({ path: a.path + '.js', external: true }))
        b.onResolve({ filter: /^[a-z@]/ }, a => a.path.startsWith('@/') || a.kind === 'entry-point' ? undefined : { path: a.path, external: true })
      },
    }],
  })
  if (which === 'old') rmSync(join(CACHE, `old-${process.pid}`), { recursive: true, force: true })
  return outfile
}

// ---- Results ------------------------------------------------------------------------------------
export const sleep = ms => new Promise(r => setTimeout(r, ms))
export const results = []
export function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail: String(detail) })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  [${detail}]`}`)
  return !!ok
}
export const note = (...a) => console.log('      ', ...a)
/** The error message of a call that must be refused; null when it went through. */
export const refused = async work => { try { await (typeof work === 'function' ? work() : work); return null } catch (e) { return e.message || String(e) } }
export const settle = async list => (await Promise.allSettled(list)).map(r => r.status === 'fulfilled' ? { ok: true, value: r.value } : { ok: false, error: r.reason?.message ?? String(r.reason) })
export const until = async (test, ms = 10000, step = 100) => {
  for (const end = Date.now() + ms; ;) { const v = await test(); if (v) return v; if (Date.now() > end) return v; await sleep(step) }
}
export const pct = (list, p) => { const s = [...list].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))]) : NaN }
/** Saves the part's results, closes every socket and ends the process (Realtime timers would keep it alive). */
export async function finish(part) {
  mkdirSync(CACHE, { recursive: true })
  const failed = results.filter(r => !r.ok)
  writeFileSync(join(CACHE, `result-${part}.json`), JSON.stringify(results, null, 1))
  console.log(`\n[${part}] checks=${results.length} failed=${failed.length}`)
  for (const f of failed) console.log(`  FAILED ${f.name}  ${f.detail}`)
  shell?.stdin.end()
  process.exit(failed.length ? 1 : 0)
}
export const arg = name => process.argv.includes(`--${name}`)

// Next's after() only works inside a request; the app logs that and carries on.
for (const level of ['error', 'warn']) {
  const say = console[level]
  console[level] = (...a) => { if (!a.some(x => /outside a request scope/.test(String(x?.message ?? x)))) say(...a) }
}
/**
 * Realtime drops messages above a tenant's limit per second: 100 on a local stack and on Supabase Free, 500 on Pro.
 * The functional parts run with 2500, so that their result does not depend on how many run at once; load.mjs measures the limits.
 */
export async function realtimeLimit(perSecond) {
  // A trigger, because Realtime writes its default limits again each time it starts.
  execFileSync('docker', ['exec', '-i', DB, 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-q', '-v', 'ON_ERROR_STOP=1'], { input: `
    SET client_min_messages = error;
    CREATE OR REPLACE FUNCTION _realtime.rehearsal_limit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      NEW.max_events_per_second := ${perSecond}; NEW.max_joins_per_second := 2500; NEW.max_concurrent_users := 10000; RETURN NEW; END $$;
    DROP TRIGGER IF EXISTS rehearsal_limit ON _realtime.tenants;
    CREATE TRIGGER rehearsal_limit BEFORE INSERT OR UPDATE ON _realtime.tenants FOR EACH ROW EXECUTE FUNCTION _realtime.rehearsal_limit();
    UPDATE _realtime.tenants SET name = name;` })
  execFileSync('docker', ['restart', `supabase_realtime_${PROJECT}`], { stdio: 'ignore' })
  // The first join after a start can hang while Realtime connects to the database: try until one works.
  await until(async () => {
    const db = anonClient(), ch = db.channel('warm-up').on('postgres_changes', { event: '*', schema: 'public', table: 'drafts' }, () => {})
    const ok = await new Promise(r => { ch.subscribe(s => r(s === 'SUBSCRIBED')); setTimeout(() => r(false), 3000) })
    await db.removeAllChannels(); return ok
  }, 60000, 500)
}
/** Moves a running clock into the past. Replica role, because the clock trigger refuses a back-dated start. */
export const backdate = (draft, seconds = 300) => sql(`BEGIN; SET LOCAL session_replication_role = replica;
  UPDATE drafts SET turn_started_at = now() - interval '${seconds} seconds' WHERE id = '${draft}'; COMMIT;`)

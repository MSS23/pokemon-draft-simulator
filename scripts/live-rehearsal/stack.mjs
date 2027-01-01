// The rehearsal's own local Supabase, outside the repo: project `draft-rehearsal`, ports 564xx, Postgres 17 like production.
// Starts with migrations up to 065. `node stack.mjs up | reset | stop | down` (down also deletes its volume, and only its own).
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MIGRATIONS, PROJECT, ROOT, STACK, DB, realtimeLimit, sql, until } from './lib.mjs'

const CLI = join(ROOT, 'node_modules', 'supabase', 'bin', process.platform === 'win32' ? 'supabase.exe' : 'supabase')
const cli = (...a) => execFileSync(existsSync(CLI) ? CLI : 'supabase', a, { cwd: STACK, stdio: ['ignore', 'inherit', 'inherit'] })
const LAST = '20261227180000' // 065, what production has

function prepare() {
  const dir = join(STACK, 'supabase', 'migrations')
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true })
  for (const f of readdirSync(MIGRATIONS)) if (f.endsWith('.sql') && f.slice(0, 14) <= LAST) copyFileSync(join(MIGRATIONS, f), join(dir, f))
  writeFileSync(join(STACK, 'supabase', 'config.toml'), `project_id = "${PROJECT}"
[api]
port = 56421
schemas = ["public", "graphql_public"]
extra_search_path = ["public", "extensions"]
max_rows = 1000
[db]
port = 56422
shadow_port = 56420
major_version = 17
[db.seed]
enabled = false
[studio]
enabled = false
[local_smtp]
enabled = false
[storage]
enabled = false
[analytics]
enabled = false
[edge_runtime]
enabled = false
`)
}
export async function up() {
  prepare()
  cli('start', '-x', 'studio,imgproxy,mailpit,edge-runtime,logflare,vector')
}
/** Back to 065 with the production-like data. */
export async function reset() {
  prepare()
  const running = (() => { try { return execFileSync('docker', ['ps', '-q', '-f', `name=^${DB}$`]).toString().trim() } catch { return '' } })()
  if (running) cli('db', 'reset', '--no-seed'); else { await up(); cli('db', 'reset', '--no-seed') }
  await until(() => sql('SELECT 1').catch(() => null), 60000, 500)
  await sql(readFileSync(join(import.meta.dirname, 'seed.sql'), 'utf8'))
  await realtimeLimit(2500)
}
export const stop = () => cli('stop')
if (process.argv[1]?.endsWith('stack.mjs')) {
  const what = process.argv[2]
  if (what === 'up') await up(); else if (what === 'reset') await reset(); else if (what === 'stop') stop()
  else if (what === 'down') cli('stop', '--no-backup'); else console.log('node scripts/live-rehearsal/stack.mjs up | reset | stop | down')
}

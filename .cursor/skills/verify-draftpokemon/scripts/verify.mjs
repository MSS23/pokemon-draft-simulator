#!/usr/bin/env node
// Drives a local production build of DraftPokemon with placeholder keys. See ../SKILL.md.
//   verify.mjs launch | doctor [run] | drive <feature|all> [run] | cleanup [run]
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUILD_MARKER, freePort, isolatedEnv, sourceFingerprint } from '../../../../scripts/local-gate-env.mjs'

process.chdir(fileURLToPath(new URL('../../../../', import.meta.url)))
const ROOT = 'gate-artifacts/verify'
const JOURNEYS = '.cursor/skills/verify-draftpokemon/journeys'
const features = readdirSync(JOURNEYS).filter((f) => f.endsWith('.verify.ts')).map((f) => f.replace('.verify.ts', ''))

const fail = (message) => {
  console.error(`verify: ${message}`)
  process.exit(1)
}
const alive = (pid) => {
  try { process.kill(pid, 0); return true } catch (error) { return error.code === 'EPERM' }
}
/** PIDs listening on the port, so a reused PID is never mistaken for our server. */
const listeners = (port) => {
  try {
    if (process.platform !== 'win32') {
      return execFileSync('lsof', ['-t', `-iTCP:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number)
    }
    return execFileSync('netstat', ['-ano'], { encoding: 'utf8' }).split('\n').map((line) => line.trim().split(/\s+/))
      .filter((cols) => cols[0] === 'TCP' && cols[1].endsWith(`:${port}`) && /:0$/.test(cols[2])).map((cols) => Number(cols.at(-1)))
  } catch { return [] }
}
const status = async (url) => {
  try { return (await fetch(url, { signal: AbortSignal.timeout(20_000) })).status } catch { return 0 }
}
const buildFingerprint = () => (existsSync(BUILD_MARKER) ? JSON.parse(readFileSync(BUILD_MARKER, 'utf8')).fingerprint : null)

const instances = () =>
  (existsSync(ROOT) ? readdirSync(ROOT) : []).filter((run) => existsSync(`${ROOT}/${run}/instance.json`))
    .map((run) => ({ run, dir: `${ROOT}/${run}`, ...JSON.parse(readFileSync(`${ROOT}/${run}/instance.json`, 'utf8')) }))
const pick = (run) => {
  const found = instances().filter((i) => !run || i.run === run)
  if (found.length === 1) return found[0]
  fail(found.length ? `several instances are recorded, name one: ${found.map((i) => i.run).join(', ')}` : 'no instance is recorded. Run launch first.')
}

async function launch() {
  if (buildFingerprint() !== sourceFingerprint()) {
    const running = instances().filter((i) => listeners(i.port).includes(i.pid))
    if (running.length) fail(`the source changed, and a rebuild would break the running instance ${running[0].run}. Clean it up first.`)
    console.log('No placeholder build of the current source in .next. Building (2 to 4 minutes).')
    const build = spawnSync(process.execPath, ['scripts/with-heavy-lock.mjs', 'node', 'scripts/local-gate.mjs', 'build'], { stdio: 'inherit' })
    if (build.status !== 0) fail('the build failed')
  }
  const run = new Date().toISOString().replace(/[:.]/g, '-')
  const dir = `${ROOT}/${run}`
  mkdirSync(dir, { recursive: true })
  const port = await freePort()
  const log = openSync(`${dir}/server.log`, 'a')
  const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(port)], {
    env: isolatedEnv(port), detached: true, windowsHide: true, stdio: ['ignore', log, log],
  })
  server.unref()
  const instance = { pid: server.pid, port, url: `http://localhost:${port}`, buildId: readFileSync('.next/BUILD_ID', 'utf8').trim(), fingerprint: buildFingerprint() }
  writeFileSync(`${dir}/instance.json`, JSON.stringify(instance, null, 2))
  // Ready = the screens the journeys start from render, not just an open port.
  for (let tries = 0; tries < 60; tries++) {
    if (!alive(server.pid)) break
    if ((await status(`${instance.url}/mock-draft`)) === 200 && (await status(`${instance.url}/data/format-manifest.json`)) === 200) {
      console.log(`READY ${instance.url}\nrun: ${run}\nevidence: ${path.resolve(dir)}`)
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  console.error(readFileSync(`${dir}/server.log`, 'utf8').slice(-2000))
  stop({ ...instance, run, dir })
  fail('the server did not become ready')
}

async function doctor(instance) {
  const checks = [
    ['process is alive', alive(instance.pid)],
    ['port is owned by that process', listeners(instance.port).includes(instance.pid)],
    ['.next is still the placeholder build it started from', buildFingerprint() === instance.fingerprint],
    ['the build matches the current source', sourceFingerprint() === instance.fingerprint],
    ['the server serves that build', (await status(`${instance.url}/_next/static/${instance.buildId}/_buildManifest.js`)) === 200],
    ['the Pokemon data is served', (await status(`${instance.url}/data/format-manifest.json`)) === 200],
  ]
  console.log(`doctor ${instance.run} ${instance.url} (pid ${instance.pid})`)
  for (const [name, ok] of checks) console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}`)
  return checks.every(([, ok]) => ok)
}

async function drive(feature, instance) {
  if (!(await doctor(instance))) fail('doctor failed, so nothing was driven')
  const result = spawnSync(process.execPath, [
    'node_modules/@playwright/test/cli.js', 'test', '--config', `${JOURNEYS}/playwright.config.ts`,
    ...(feature === 'all' ? [] : [`${feature}.verify.ts`]),
  ], { stdio: 'inherit', env: { ...process.env, VERIFY_BASE_URL: instance.url, VERIFY_DIR: path.resolve(instance.dir) } })
  console.log(`evidence: ${path.resolve(instance.dir)}`)
  process.exit(result.status ?? 1)
}

function stop(instance) {
  // Only the server this run started: its PID must still own its port, or never have opened it.
  const owned = listeners(instance.port)
  if (owned.includes(instance.pid)) process.kill(instance.pid)
  else if (owned.length) console.log(`port ${instance.port} now belongs to another process; left alone`)
  else if (alive(instance.pid)) console.log(`pid ${instance.pid} is alive but does not own port ${instance.port}; left alone, check it by hand`)
  rmSync(`${instance.dir}/instance.json`)
  console.log(`cleaned up ${instance.run}. Evidence kept: ${path.resolve(instance.dir)}`)
}

const [command, ...args] = process.argv.slice(2)
if (command === 'launch') await launch()
else if (command === 'doctor') process.exit((await doctor(pick(args[0]))) ? 0 : 1)
else if (command === 'drive' && (args[0] === 'all' || features.includes(args[0]))) await drive(args[0], pick(args[1]))
else if (command === 'cleanup') stop(pick(args[0]))
else fail(`usage: launch | doctor [run] | drive <${['all', ...features].join('|')}> [run] | cleanup [run]`)

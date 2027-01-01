// The whole rehearsal with one command: node scripts/live-rehearsal/run.mjs [--from=065|066|...] [--keep]
// 065 + production-like data, then 066 to 075 one at a time; after each step this checkout and origin/main play on it.
// Last: access and load. Logs and results are in node_modules/.cache/live-rehearsal. Stops its own stack unless --keep.
import { spawn } from 'node:child_process'
import { mkdirSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CACHE } from './lib.mjs'
import { reset, stop } from './stack.mjs'

mkdirSync(CACHE, { recursive: true })
const from = process.argv.find(a => a.startsWith('--from='))?.slice(7) ?? '065'
let failed = 0
const part = (script, ...args) => new Promise(done => {
  const name = [script, ...args].join(' '), file = join(CACHE, `log-${level}-${name.replace(/[^\w]+/g, '-')}.txt`), out = openSync(file, 'w')
  const t = Date.now()
  spawn(process.execPath, [join(import.meta.dirname, `${script}.mjs`), ...args], { stdio: ['ignore', out, out] }).on('close', code => {
    const text = readFileSync(file, 'utf8'), passed = (text.match(/^PASS/gm) ?? []).length
    if (code) failed++
    console.log(`${code ? 'FAIL' : 'ok  '} [${level}] ${name}: ${passed} passed, ${Math.round((Date.now() - t) / 1000)} s`)
    for (const l of text.match(/^FAIL.*/gm) ?? (code ? [text.slice(-500)] : [])) console.log(`       ${l.slice(0, 600)}`)
    done()
  })
})
let level = '065'
if (from === '065') await reset()
for (level of ['065', '066', '067', '068', '069', '070', '071', '072', '073', '074', '075'].filter(l => l >= from)) {
  if (level !== '065') await part('upgrade', `--only=${level}`)
  if (level === '065') await part('access') // what is open before 068
  const play = build => ['snake,season', 'auction', 'queue'].map(p => part('play', `--build=${build}`, `--only=${p}`))
  await Promise.all(play('new'))
  await Promise.all(play('old'))
  await part('routes') // alone: it writes thousands of rows at once, which delays Realtime for every room
}
level = '075'
await part('access')
await reset() // the parts above left thousands of rooms; load is measured at production's size
await part('upgrade')
await part('load', '--limits=500,100', '--seconds=30')
if (!process.argv.includes('--keep')) stop()
console.log(failed ? `\n${failed} part(s) failed` : '\nEverything passed')
process.exit(failed ? 1 : 0)

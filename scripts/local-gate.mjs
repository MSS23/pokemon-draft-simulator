// Local gate (npm run check): lint, typecheck, unit tests, production build,
// Playwright smoke. Stops at the first failure. See AGENTS.md "Local gate".
// `node scripts/local-gate.mjs build` runs only the build step (used by the verify skill).
import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { BUILD_MARKER, freePort, isolatedEnv, sourceFingerprint } from './local-gate-env.mjs'

// A new folder per run: nothing from an earlier run is deleted or mistaken for this one.
const artifacts = `gate-artifacts/gate-${new Date().toISOString().replace(/[:.]/g, '-')}`
const env = { ...isolatedEnv(await freePort()), GATE_ARTIFACTS: artifacts }

// Tools are called through node: npm's Windows shims break on the "&" in this repo's path.
const steps = [
  ['lint', ['node_modules/eslint/bin/eslint.js']],
  // Own tsconfig: route types left in .next by another branch's build would fail the typecheck.
  ['typecheck', ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.gate.json']],
  // vitest's 5 s default fails tests that import modules lazily when antivirus or other work slows file reads.
  ['unit tests', ['node_modules/vitest/vitest.mjs', 'run', '--testTimeout=30000', '--hookTimeout=30000']],
  ['build', ['node_modules/next/dist/bin/next', 'build'], env],
  ['smoke', ['node_modules/@playwright/test/cli.js', 'test', '--config', 'playwright.gate.config.ts'], env],
]

const only = process.argv[2]
const selected = only ? steps.filter(([name]) => name === only) : steps
if (selected.length === 0) {
  console.error(`Unknown gate step "${only}". Steps: ${steps.map(([name]) => name).join(', ')}`)
  process.exit(2)
}

const timings = []
for (const [name, args, stepEnv = process.env] of selected) {
  console.log(`\n=== gate: ${name} ===`)
  const start = Date.now()
  const fingerprint = name === 'build' ? sourceFingerprint() : null
  const { status, error } = spawnSync(process.execPath, args, { stdio: 'inherit', env: stepEnv })
  const seconds = ((Date.now() - start) / 1000).toFixed(1)
  if (status !== 0) {
    console.error(`\nGATE FAILED at ${name} after ${seconds}s${error ? `: ${error.message}` : ''}`)
    process.exit(1)
  }
  if (fingerprint) writeFileSync(BUILD_MARKER, JSON.stringify({ fingerprint }))
  timings.push(`  pass  ${name} (${seconds}s)`)
}
console.log(`\n${only ? `GATE STEP GREEN (${only} only)` : 'GATE GREEN'}\n${timings.join('\n')}`)
if (!only) console.log(`Screenshots: ${artifacts}/screenshots`)

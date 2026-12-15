// Shared by the local gate and the verify skill (.cursor/skills/verify-draftpokemon).
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createServer } from 'node:net'

export const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })

// Build and server never see real keys: process env beats .env.local in Next, and
// an empty value stays empty. The hosts cannot resolve or connect, so no page can
// reach a real database, Clerk or telemetry project, whatever .env.local holds.
// pk_live only because Clerk redirects every signed-out pk_test page to its own host.
export const isolatedEnv = (port) => {
  const siteUrl = `http://localhost:${port}`
  return {
    ...process.env,
    NODE_ENV: 'production',
    NEXT_TELEMETRY_DISABLED: '1',
    GATE_PORT: String(port),
    NEXT_PUBLIC_SITE_URL: siteUrl,
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:9',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'local-gate-placeholder',
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: `pk_live_${Buffer.from('clerk.local-gate.invalid$').toString('base64')}`,
    CLERK_SECRET_KEY: 'local-gate-placeholder',
    NEXT_PUBLIC_CLERK_AUTHORIZED_PARTIES: siteUrl,
    SUPABASE_SERVICE_ROLE_KEY: '',
    CRON_SECRET: '',
    DISCORD_FEEDBACK_WEBHOOK_URL: '',
    NEXT_PUBLIC_POSTHOG_KEY: '',
    NEXT_PUBLIC_SENTRY_DSN: '',
    SENTRY_AUTH_TOKEN: '',
    UPSTASH_REDIS_REST_URL: '',
    UPSTASH_REDIS_REST_TOKEN: '',
    VERCEL_OIDC_TOKEN: '',
  }
}

// Written after a placeholder build. Any later `next build` empties .next, so the file
// never vouches for a build made with real keys.
export const BUILD_MARKER = '.next/local-gate-build.json'

// Hash of everything that goes into the build, committed or not.
const BUILD_INPUTS = ['src', 'public', 'data', '*.config.*', 'package-lock.json', 'tsconfig.json', 'scripts/local-gate-env.mjs']
export const sourceFingerprint = () => {
  const git = (args, input) => execFileSync('git', args, { input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'] })
  const files = git(['-c', 'core.quotePath=false', 'ls-files', '-co', '--exclude-standard', '--', ...BUILD_INPUTS])
    .split('\n').filter((file) => file && existsSync(file)).sort()
  const hashes = git(['hash-object', '--stdin-paths'], `${files.join('\n')}\n`)
  return createHash('sha256').update(files.join('\n')).update(hashes).digest('hex').slice(0, 16)
}

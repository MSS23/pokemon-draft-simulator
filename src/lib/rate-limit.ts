import { Ratelimit } from '@upstash/ratelimit'
// The fetch-only entry: the default (nodejs) entry reads process.version, which
// the Edge bundler flags as an unsupported Node.js API in middleware.
import { Redis } from '@upstash/redis/cloudflare'
import { NextResponse, type NextRequest } from 'next/server'

// ============================================================================
// RATE LIMITING — Upstash Redis, else the database for `shared` rules, else in-memory
// ============================================================================

export class InMemoryRateLimiter {
  private requests = new Map<string, { timestamps: number[]; windowMs: number }>()

  isAllowed(key: string, limit: number, windowMs: number): boolean {
    const now = Date.now()
    const timestamps = this.requests.get(key)?.timestamps ?? []
    const validTimestamps = timestamps.filter(t => now - t < windowMs)

    if (validTimestamps.length >= limit) return false

    validTimestamps.push(now)
    this.requests.set(key, { timestamps: validTimestamps, windowMs })

    if (this.requests.size > 10000) {
      // Each entry by its own window: this call's may be a minute, the entry's an hour.
      for (const [entryKey, entry] of this.requests) {
        if (entry.timestamps.every(t => now - t >= entry.windowMs)) this.requests.delete(entryKey)
      }
    }
    return true
  }

  /** How long until isAllowed would say yes again, for a key it just refused. */
  retryAfterMs(key: string, limit: number, windowMs: number): number {
    const timestamps = this.requests.get(key)?.timestamps ?? []
    return (timestamps[timestamps.length - limit] ?? Date.now()) + windowMs - Date.now()
  }

  get size(): number {
    return this.requests.size
  }
}

interface RateLimitRule {
  limit: number
  window: number
  /** Upstash key prefix. Rules without one are in-memory only. */
  prefix?: string
  /**
   * Without Upstash, count in the database so the limit holds across server instances. One extra round
   * trip per request: only for rare, abuse-sensitive calls, never polling, autosave, ticks or sprites.
   */
  shared?: boolean
}

// SEC-AUDIT (vibe-security): Map matches REAL routes under src/app/api/**.
// First matching prefix wins, so put narrower paths above broader ones.
export const RATE_LIMITS: Record<string, RateLimitRule> = {
  '/api/draft/create': { limit: 10, window: 3600000, prefix: 'rl:drafts', shared: true },
  // Room lookups are signed out, so a league night on one wifi shares a bucket: 16 players, 5 calls each.
  '/api/draft/join': { limit: 90, window: 60000, prefix: 'rl:joins', shared: true },
  '/api/tournament/create': { limit: 10, window: 3600000, prefix: 'rl:tournaments', shared: true },
  '/api/user/prep': { limit: 480, window: 60000, prefix: 'rl:prep' }, // Multiple independent editors autosave.
  '/api/user/game-notes': { limit: 240, window: 60000, prefix: 'rl:game-notes' }, // 350 ms autosave plus reads
  '/api/user/export': { limit: 5, window: 3600000, prefix: 'rl:export', shared: true },
  '/api/user': { limit: 5, window: 60000, prefix: 'rl:user', shared: true },   // 5/min — tight: delete is destructive
  '/api/ai': { limit: 10, window: 3600000, prefix: 'rl:ai', shared: true },    // 10/hr — AI analysis is expensive
  '/api/sheets': { limit: 10, window: 60000, prefix: 'rl:sheets', shared: true }, // public proxy — prevent free use as a CSV fetcher
  '/api/feedback': { limit: 3, window: 3600000, prefix: 'rl:feedback', shared: true }, // Discord webhook spam guard
  '/api/replay': { limit: 30, window: 60000, prefix: 'rl:replay', shared: true }, // each call fetches a Showdown replay upstream
  '/api/discord': { limit: 120, window: 60000, prefix: 'rl:discord' }, // fire-and-forget nudges after picks and results
  '/api/pb/rooms/create': { limit: 20, window: 3600000, prefix: 'rl:pb-create', shared: true }, // guest 1v1 rooms: rematches reuse the room
  '/api/pb': { limit: 240, window: 60000, prefix: 'rl:pb' }, // 2 s polling (30/min per tab) plus actions; two players may share an IP
  // CDN-cached roster fan-out: high ceiling so bursts never 429, still caps
  // random-id misses that fetch PokeAPI upstream; in-memory to avoid a Redis
  // round-trip per sprite.
  '/api/pokemon': { limit: 200, window: 60000 },
  // Not under /api: a share image is drawn for every new title. In memory, because link crawlers share addresses.
  '/og-image': { limit: 60, window: 60000 },
  '/api/': { limit: 100, window: 60000, prefix: 'rl:api' },
}

const hasRedis = !!(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN)

let upstashLimiters: Record<string, Ratelimit> | null = null

try {
  if (hasRedis) {
    const redis = new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL!,
      token: process.env.UPSTASH_REDIS_REST_TOKEN!,
    })
    upstashLimiters = {}
    for (const rule of Object.values(RATE_LIMITS)) {
      if (!rule.prefix) continue
      upstashLimiters[rule.prefix] = new Ratelimit({
        redis,
        limiter: Ratelimit.slidingWindow(rule.limit, `${rule.window} ms`),
        prefix: rule.prefix,
      })
    }
  } else if (process.env.NODE_ENV === 'production' && process.env.NEXT_PHASE !== 'phase-production-build') {
    // Per-isolate memory resets on recycle and is not shared across regions,
    // so brute-force/spam limits do not hold at scale without Redis or the database.
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      console.error('[RateLimit] UPSTASH_REDIS_REST_* and SUPABASE_SERVICE_ROLE_KEY unset in production; using per-instance in-memory limits')
    }
  }
} catch (err) {
  console.error('[RateLimit] Failed to initialize Upstash Redis:', err)
  upstashLimiters = null
}

const inMemoryLimiter = new InMemoryRateLimiter()

/** Shared rules only: when a refused key may ask again. Until then this instance answers without the database. */
const refusedUntil = new Map<string, number>()

const DB_TIMEOUT_MS = 1000
let dbFailureLogged = false

/**
 * One hit on the limit all instances share (hit_rate_limit, migration 073). Returns the seconds to wait,
 * 0 when allowed, or null when the database cannot say: no key, not migrated, down or slow.
 * Plain fetch, because supabase-js would add its whole bundle to the middleware.
 */
export async function hitSharedLimit(key: string, rule: Pick<RateLimitRule, 'limit' | 'window'>): Promise<number | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!url || !serviceKey) return null
  try {
    // Keyed with the secret: a plain hash of an IPv4 address can be reversed by trying them all.
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${serviceKey}|${key}`))
    const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
    const res = await fetch(`${url}/rest/v1/rpc/hit_rate_limit`, {
      method: 'POST',
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_key: hash, p_limit: rule.limit, p_window_seconds: Math.ceil(rule.window / 1000) }),
      cache: 'no-store',
      signal: AbortSignal.timeout(DB_TIMEOUT_MS),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const [row] = await res.json() as { allowed: boolean; retry_after: number }[]
    if (typeof row?.allowed !== 'boolean') throw new Error('unexpected reply')
    return row.allowed ? 0 : row.retry_after
  } catch (err) {
    if (!dbFailureLogged) {
      dbFailureLogged = true
      console.error('[RateLimit] Shared limits unavailable (is migration 073 applied?); using per-instance in-memory limits:', err)
    }
    return null
  }
}

/**
 * Bucket key. Only the verified Clerk userId (from auth()) or the
 * platform-set forwarding headers are trusted; never a client-chosen header.
 */
export function getClientId(request: NextRequest, userId?: string | null): string {
  if (userId) return `user:${userId}`
  // Vercel overwrites x-forwarded-for; the first entry is the client IP.
  const forwardedFor = request.headers.get('x-forwarded-for')
  const ip = (forwardedFor ? forwardedFor.split(',')[0].trim() : null) ||
             request.headers.get('x-real-ip') ||
             'unknown'
  return `ip:${ip}`
}

export function findRateLimitRule(pathname: string): [path: string, rule: RateLimitRule] {
  for (const [path, rule] of Object.entries(RATE_LIMITS)) {
    if (path !== '/api/' && pathname.startsWith(path)) return [path, rule]
  }
  return ['/api/', RATE_LIMITS['/api/']]
}

export async function applyRateLimit(
  request: NextRequest,
  requestId: string,
  userId?: string | null,
): Promise<NextResponse | null> {
  const { pathname } = request.nextUrl
  if (!pathname.startsWith('/api/') && pathname !== '/og-image') return null
  // Signed webhooks (Clerk/Svix) retry in bursts from shared IPs; the signature check is their gate.
  if (pathname.startsWith('/api/webhooks/')) return null

  const clientId = getClientId(request, userId)
  const [rulePath, rule] = findRateLimitRule(pathname)
  const { limit, window: windowMs } = rule
  // Per-rule bucket so a busy default route cannot exhaust a tight one (and vice versa).
  const memoryKey = `${clientId}|${rulePath}`
  const isRead = request.method === 'GET' || request.method === 'HEAD'
  const limiter = rule.prefix ? upstashLimiters?.[rule.prefix] : undefined

  const hitMemory = () => {
    // 3x the limit since in-memory state resets between serverless invocations
    const allowed = inMemoryLimiter.isAllowed(memoryKey, limit * 3, windowMs)
    if (!allowed) retryAfterMs = inMemoryLimiter.retryAfterMs(memoryKey, limit * 3, windowMs)
    return allowed
  }

  let isAllowed: boolean
  let retryAfterMs = windowMs
  if (limiter) {
    try {
      const result = await limiter.limit(clientId)
      isAllowed = result.success
      if (!isAllowed) retryAfterMs = result.reset - Date.now()
    } catch (err) {
      if (!isRead) {
        // Fail closed: a Redis outage must not reopen brute-force/spam routes.
        console.error('[RateLimit] Redis call failed; rejecting non-GET request:', err)
        return NextResponse.json(
          { error: 'Service temporarily unavailable', requestId },
          { status: 503, headers: { 'Retry-After': '30', 'X-Request-Id': requestId } },
        )
      }
      console.warn('[RateLimit] Redis call failed; falling back to in-memory for GET:', err)
      isAllowed = hitMemory()
    }
  } else if (rule.shared) {
    const refusedMs = (refusedUntil.get(memoryKey) ?? 0) - Date.now()
    if (refusedMs > 0) {
      isAllowed = false
      retryAfterMs = refusedMs
    } else {
      const wait = await hitSharedLimit(memoryKey, rule)
      // Memory counts only when the database cannot, so a refused request never uses up the local allowance.
      isAllowed = wait === null ? hitMemory() : wait === 0
      if (wait) retryAfterMs = wait * 1000
      if (!isAllowed) {
        refusedUntil.set(memoryKey, Date.now() + retryAfterMs)
        // Full: forget the oldest one. The database still refuses it.
        if (refusedUntil.size > 10000) refusedUntil.delete(refusedUntil.keys().next().value!)
      }
    }
  } else {
    isAllowed = hitMemory()
  }

  if (isAllowed) return null

  const retryAfter = Math.max(1, Math.ceil(retryAfterMs / 1000))

  return NextResponse.json(
    {
      error: 'Rate limit exceeded',
      message: 'Too many requests. Please try again later.',
      retryAfter,
      requestId,
    },
    {
      status: 429,
      headers: {
        'Retry-After': String(retryAfter),
        'X-RateLimit-Limit': String(limit),
        'X-RateLimit-Remaining': '0',
        'X-Request-Id': requestId,
      },
    },
  )
}

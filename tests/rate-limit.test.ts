import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { InMemoryRateLimiter, getClientId, applyRateLimit } from '@/lib/rate-limit'

describe('RateLimiter', () => {
  let limiter: InMemoryRateLimiter

  beforeEach(() => {
    limiter = new InMemoryRateLimiter()
    vi.useRealTimers()
  })

  // =========================================================================
  // Basic allow/block behavior
  // =========================================================================
  describe('basic rate limiting', () => {
    it('a flood of short-window keys does not erase an hourly limit', () => {
      vi.useFakeTimers()
      expect(limiter.isAllowed('host|create', 1, 3_600_000)).toBe(true)
      vi.advanceTimersByTime(120_000)
      for (let i = 0; i <= 10_000; i++) limiter.isAllowed(`ip:${i}`, 100, 60_000)
      expect(limiter.isAllowed('host|create', 1, 3_600_000)).toBe(false)
      vi.useRealTimers()
    })

    it('should allow requests under the limit', () => {
      const limit = 5
      const windowMs = 60000

      for (let i = 0; i < limit; i++) {
        expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(true)
      }
    })

    it('should block requests that exceed the limit', () => {
      const limit = 3
      const windowMs = 60000

      // Use up the limit
      for (let i = 0; i < limit; i++) {
        expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(true)
      }

      // This should be blocked
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(false)
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(false)
    })

    it('should track different keys independently', () => {
      const limit = 2
      const windowMs = 60000

      // User 1 uses all their requests
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(true)
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(true)
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(false)

      // User 2 should still be allowed
      expect(limiter.isAllowed('user-2', limit, windowMs)).toBe(true)
      expect(limiter.isAllowed('user-2', limit, windowMs)).toBe(true)
      expect(limiter.isAllowed('user-2', limit, windowMs)).toBe(false)
    })

    it('should allow exactly the limit number of requests', () => {
      const limit = 10
      const windowMs = 60000

      let allowedCount = 0
      for (let i = 0; i < limit + 5; i++) {
        if (limiter.isAllowed('user-1', limit, windowMs)) {
          allowedCount++
        }
      }

      expect(allowedCount).toBe(limit)
    })
  })

  // =========================================================================
  // Window expiry
  // =========================================================================
  describe('window expiry', () => {
    it('should reset after the time window expires', () => {
      vi.useFakeTimers()

      const limit = 2
      const windowMs = 1000

      // Use up the limit
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(true)
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(true)
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(false)

      // Advance past the window
      vi.advanceTimersByTime(windowMs + 1)

      // Should be allowed again
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(true)
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(true)
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(false)

      vi.useRealTimers()
    })

    it('should only expire old timestamps, not recent ones', () => {
      vi.useFakeTimers()

      const limit = 3
      const windowMs = 1000

      // First request at t=0
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(true)

      // Second request at t=400
      vi.advanceTimersByTime(400)
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(true)

      // Third request at t=800
      vi.advanceTimersByTime(400)
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(true)

      // Blocked at t=800
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(false)

      // At t=1001, the first request (t=0) should have expired
      vi.advanceTimersByTime(201)

      // Should allow one more (2 still valid from t=400 and t=800)
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(true)

      // But no more
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(false)

      vi.useRealTimers()
    })
  })

  // =========================================================================
  // Memory management (stale entry purging)
  // =========================================================================
  describe('stale entry purging', () => {
    it('should purge stale entries when map exceeds 10000 keys', () => {
      vi.useFakeTimers()

      const limit = 1
      const windowMs = 1000

      // Fill up with 10001 keys
      for (let i = 0; i <= 10000; i++) {
        limiter.isAllowed(`user-${i}`, limit, windowMs)
      }

      expect(limiter.size).toBe(10001)

      // Advance past the window so all entries are stale
      vi.advanceTimersByTime(windowMs + 1)

      // Next isAllowed call with a new key triggers purge (map > 10000)
      // But actually, after time advance, the map still has 10001 entries.
      // We need one more call to trigger the purge logic.
      // Add another key to make it > 10000 (it already is)
      limiter.isAllowed('new-user', limit, windowMs)

      // After purge, stale entries should be removed.
      // Only 'new-user' should remain (with a valid timestamp).
      expect(limiter.size).toBe(1)

      vi.useRealTimers()
    })

    it('should keep entries with valid timestamps during purge', () => {
      vi.useFakeTimers()

      const limit = 2
      const windowMs = 5000

      // Create 10001 entries: first 10000 will be stale, last one will be recent
      for (let i = 0; i < 10000; i++) {
        limiter.isAllowed(`old-user-${i}`, limit, windowMs)
      }

      // Advance past window for the old entries
      vi.advanceTimersByTime(windowMs + 1)

      // Add a fresh entry to push size over 10000 and have a valid entry
      limiter.isAllowed('fresh-user', limit, windowMs)

      expect(limiter.size).toBeGreaterThanOrEqual(1)

      // Add one more to trigger purge (size is now 10001)
      limiter.isAllowed('another-fresh', limit, windowMs)

      // After purge: only entries with valid timestamps survive
      // 'fresh-user' and 'another-fresh' should remain
      expect(limiter.size).toBeLessThanOrEqual(2)

      vi.useRealTimers()
    })

    it('should not purge when map is under 10000 entries', () => {
      const limit = 1
      const windowMs = 1000

      // Add 100 entries (well under 10000)
      for (let i = 0; i < 100; i++) {
        limiter.isAllowed(`user-${i}`, limit, windowMs)
      }

      expect(limiter.size).toBe(100)

      // Add one more -- should NOT trigger purge
      limiter.isAllowed('user-extra', limit, windowMs)

      // All entries still present (no purge occurred)
      expect(limiter.size).toBe(101)
    })
  })

  // =========================================================================
  // Edge cases
  // =========================================================================
  describe('edge cases', () => {
    it('should handle limit of 0', () => {
      // With limit 0, no requests should be allowed
      expect(limiter.isAllowed('user-1', 0, 60000)).toBe(false)
    })

    it('should handle limit of 1', () => {
      expect(limiter.isAllowed('user-1', 1, 60000)).toBe(true)
      expect(limiter.isAllowed('user-1', 1, 60000)).toBe(false)
    })

    it('should handle very short window', () => {
      vi.useFakeTimers()

      const limit = 5
      const windowMs = 1 // 1ms window

      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(true)

      // Advance past the 1ms window
      vi.advanceTimersByTime(2)

      // Previous request expired, should allow again
      expect(limiter.isAllowed('user-1', limit, windowMs)).toBe(true)

      vi.useRealTimers()
    })

    it('should handle empty key string', () => {
      expect(limiter.isAllowed('', 2, 60000)).toBe(true)
      expect(limiter.isAllowed('', 2, 60000)).toBe(true)
      expect(limiter.isAllowed('', 2, 60000)).toBe(false)
    })

    it('should handle concurrent keys with different limits', () => {
      // Simulate different rate limits for different endpoints
      expect(limiter.isAllowed('api-drafts', 2, 60000)).toBe(true)
      expect(limiter.isAllowed('api-drafts', 2, 60000)).toBe(true)
      expect(limiter.isAllowed('api-drafts', 2, 60000)).toBe(false)

      // Same key but higher limit in a different call should still track accumulated timestamps
      // (limit is passed per-call, but timestamps are shared per key)
      expect(limiter.isAllowed('api-drafts', 5, 60000)).toBe(true)
    })
  })
})

function apiRequest(path: string, headers: Record<string, string> = {}, method = 'POST') {
  return new NextRequest(`http://localhost${path}`, { method, headers })
}

describe('getClientId', () => {
  it('ignores a client-supplied x-clerk-user-id header and keys on IP', () => {
    const req = apiRequest('/api/user/delete', {
      'x-clerk-user-id': 'spoofed',
      'x-forwarded-for': '203.0.113.7, 10.0.0.1',
    })
    expect(getClientId(req)).toBe('ip:203.0.113.7')
  })

  it('keys on the verified Clerk userId when present', () => {
    const req = apiRequest('/api/draft/create', { 'x-forwarded-for': '203.0.113.7' })
    expect(getClientId(req, 'user_123')).toBe('user:user_123')
  })

  it('falls back to x-real-ip, then unknown', () => {
    expect(getClientId(apiRequest('/api/x', { 'x-real-ip': '198.51.100.2' }))).toBe('ip:198.51.100.2')
    expect(getClientId(apiRequest('/api/x'))).toBe('ip:unknown')
  })
})

describe('applyRateLimit (in-memory)', () => {
  it('429s spoofed-header requests from one IP once the 3x budget is spent', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 16; i += 1) {
      const res = await applyRateLimit(
        apiRequest('/api/user/delete', {
          'x-clerk-user-id': `random-${i}`,
          'x-forwarded-for': '203.0.113.50',
        }),
        `req-${i}`,
      )
      statuses.push(res?.status ?? 200)
    }
    expect(statuses.slice(0, 15).every(s => s === 200)).toBe(true)
    expect(statuses[15]).toBe(429)
  })

  it('keeps per-route buckets separate', async () => {
    const ip = { 'x-forwarded-for': '203.0.113.60' }
    for (let i = 0; i < 15; i += 1) {
      await applyRateLimit(apiRequest('/api/user/delete', ip), 'r')
    }
    expect(await applyRateLimit(apiRequest('/api/user/delete', ip), 'r')).not.toBeNull()
    for (let i = 0; i < 30; i++) {
      expect(await applyRateLimit(apiRequest('/api/user/game-notes', ip), 'r')).toBeNull()
    }
    expect(await applyRateLimit(apiRequest('/api/health', ip, 'GET'), 'r')).toBeNull()
  })

  it('limits the share image, which is drawn for any title', async () => {
    const ip = { 'x-forwarded-for': '203.0.113.88' }
    const draw = (i: number) => applyRateLimit(apiRequest(`/og-image?title=${i}`, ip, 'GET'), 'r')
    for (let i = 0; i < 180; i++) expect(await draw(i)).toBeNull()
    expect((await draw(180))?.status).toBe(429)
  })

  it('ignores non-API paths', async () => {
    expect(await applyRateLimit(apiRequest('/draft/abc', {}, 'GET'), 'r')).toBeNull()
  })
})

describe('applyRateLimit (Redis failure)', () => {
  async function loadWithFailingRedis() {
    vi.resetModules()
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://example.upstash.io')
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'token')
    vi.doMock('@upstash/ratelimit', () => {
      class Ratelimit {
        static slidingWindow() { return {} }
        async limit(): Promise<never> { throw new Error('redis down') }
      }
      return { Ratelimit }
    })
    const mod = await import('@/lib/rate-limit')
    vi.unstubAllEnvs()
    vi.doUnmock('@upstash/ratelimit')
    return mod
  }

  it('fails closed with 503 for non-GET API requests', async () => {
    const { applyRateLimit: limit } = await loadWithFailingRedis()
    const res = await limit(apiRequest('/api/user/delete', { 'x-forwarded-for': '203.0.113.70' }), 'r')
    expect(res?.status).toBe(503)
  })

  it('falls back to in-memory for GET requests', async () => {
    const { applyRateLimit: limit } = await loadWithFailingRedis()
    const res = await limit(apiRequest('/api/formats', { 'x-forwarded-for': '203.0.113.71' }, 'GET'), 'r')
    expect(res).toBeNull()
  })
})

describe('applyRateLimit (shared limits in the database)', () => {
  const ip = { 'x-forwarded-for': '203.0.113.80' }
  const reply = (allowed: boolean, retry_after = 0) => Response.json([{ allowed, retry_after }])

  async function load(fetchImpl: typeof fetch) {
    vi.resetModules()
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.example')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key')
    const fetchMock = vi.fn(fetchImpl)
    vi.stubGlobal('fetch', fetchMock)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { applyRateLimit: limit } = await import('@/lib/rate-limit')
    return { limit, fetchMock, errors }
  }
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('429s on the first refusal with the true wait, and sends no raw address', async () => {
    const { limit, fetchMock } = await load(async () => reply(false, 1234))
    const res = await limit(apiRequest('/api/draft/create', ip), 'req-1')
    expect(res?.status).toBe(429)
    expect(res?.headers.get('Retry-After')).toBe('1234')
    expect(res?.headers.get('X-RateLimit-Limit')).toBe('10')
    expect(await res?.json()).toEqual({
      error: 'Rate limit exceeded', message: 'Too many requests. Please try again later.', retryAfter: 1234, requestId: 'req-1',
    })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://db.example/rest/v1/rpc/hit_rate_limit')
    expect(JSON.parse(String(init?.body))).toEqual({ p_key: expect.stringMatching(/^[0-9a-f]{64}$/), p_limit: 10, p_window_seconds: 3600 })
  })

  it('gives each account and each rule its own key', async () => {
    const { limit, fetchMock } = await load(async () => reply(true))
    await limit(apiRequest('/api/draft/create', ip), 'r', 'user_a')
    await limit(apiRequest('/api/draft/create', ip), 'r', 'user_b')
    await limit(apiRequest('/api/tournament/create-from-draft', ip), 'r', 'user_a')
    const keys = fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).p_key)
    expect(new Set(keys).size).toBe(3)
  })

  it('does not ask the database for polling, autosave, ticks, nudges or sprites', async () => {
    const { limit, fetchMock } = await load(async () => reply(false, 60))
    for (const path of ['/api/draft/abc/tick', '/api/user/prep', '/api/user/game-notes', '/api/discord/notify', '/api/pb/rooms/ABC123', '/api/pokemon/25', '/api/guest/session']) {
      expect(await limit(apiRequest(path, ip), 'r')).toBeNull()
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['the function is missing', async () => new Response('{}', { status: 404 })],
    ['the database is down', async () => { throw new Error('network') }],
    ['the reply is not ours', async () => Response.json({})],
  ])('uses the in-memory limit and logs once when %s', async (_why, fetchImpl) => {
    const { limit, errors } = await load(fetchImpl as typeof fetch)
    const statuses: number[] = []
    for (let i = 0; i < 31; i++) statuses.push((await limit(apiRequest('/api/draft/create', ip), 'r'))?.status ?? 200)
    expect(statuses.slice(0, 30).every(s => s === 200)).toBe(true)
    expect(statuses[30]).toBe(429)
    expect(errors).toHaveBeenCalledTimes(1)
  })

  it('gives up on a database that does not answer after about a second', async () => {
    const { limit } = await load((_url, init) => new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('timeout')))
    }))
    const started = Date.now()
    expect(await limit(apiRequest('/api/draft/create', ip), 'r')).toBeNull()
    expect(Date.now() - started).toBeLessThan(3000)
  })

  it('a retry after the stated wait gets through, and refused retries neither ask the database nor count', async () => {
    vi.useFakeTimers()
    try {
      let windowEnds = 0
      let hits = 0
      const { limit, fetchMock } = await load(async () => {
        if (Date.now() >= windowEnds) { windowEnds = Date.now() + 3_600_000; hits = 0 }
        hits++
        return reply(hits <= 3, Math.ceil((windowEnds - Date.now()) / 1000))
      })
      const send = () => limit(apiRequest('/api/feedback', ip), 'r')
      for (let i = 0; i < 3; i++) expect(await send()).toBeNull()
      vi.advanceTimersByTime(3_540_000)
      for (let i = 0; i < 50; i++) expect((await send())?.headers.get('Retry-After')).toBe('60')
      expect(fetchMock).toHaveBeenCalledTimes(4)
      vi.advanceTimersByTime(30_000)
      expect((await send())?.headers.get('Retry-After')).toBe('30')
      vi.advanceTimersByTime(30_000)
      for (let i = 0; i < 3; i++) expect(await send()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('lets 16 players on one wifi look a room up and join', async () => {
    const hits = new Map<string, number>()
    const { limit } = await load(async (_url, init) => {
      const { p_key, p_limit } = JSON.parse(String(init?.body))
      hits.set(p_key, (hits.get(p_key) ?? 0) + 1)
      return reply(hits.get(p_key)! <= p_limit, 60)
    })
    for (let player = 0; player < 16; player++) {
      for (let lookup = 0; lookup < 5; lookup++) expect(await limit(apiRequest('/api/draft/join?roomCode=abc123', ip, 'GET'), 'r')).toBeNull()
      expect(await limit(apiRequest('/api/draft/join', ip), 'r', `user_${player}`)).toBeNull()
    }
  })
})

it('the in-memory 429 says when the oldest request leaves the window', async () => {
  vi.useFakeTimers()
  try {
    const ip = { 'x-forwarded-for': '203.0.113.90' }
    for (let i = 0; i < 9; i++) await applyRateLimit(apiRequest('/api/feedback', ip), 'r')
    vi.advanceTimersByTime(600_000)
    const res = await applyRateLimit(apiRequest('/api/feedback', ip), 'r')
    expect(res?.headers.get('Retry-After')).toBe('3000')
  } finally {
    vi.useRealTimers()
  }
})

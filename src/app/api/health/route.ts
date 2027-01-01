import { NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { reportMissingServerEnv } from '@/lib/env'
import { withTimeout } from '@/lib/with-timeout'

// COST: thin liveness check — uptime monitors hit this every 30–60s. Edge
// invocations are cheaper than Node, and a short s-maxage absorbs duplicate
// pings between probes without compromising freshness.
export const runtime = 'edge'

interface ServiceCheck {
  status: 'up' | 'down' | 'unconfigured'
}

interface HealthCheck {
  status: 'healthy' | 'degraded' | 'unhealthy'
  timestamp: string
  version: string
  uptime: number
  // Public + cached: say a secret is missing, never which one.
  config?: 'missing'
  checks: {
    database: ServiceCheck
  }
}

const startTime = Date.now()

export async function GET() {
  const health: HealthCheck = {
    status: 'healthy',
    timestamp: new Date().toISOString(),
    version: '0.1.2',
    uptime: Math.floor((Date.now() - startTime) / 1000),
    checks: {
      database: { status: 'unconfigured' },
    },
  }

  if (reportMissingServerEnv().length > 0) {
    health.status = 'degraded'
    health.config = 'missing'
  }

  // Check database
  if (!supabase) {
    health.status = 'degraded'
  } else {
    try {
      const { error } = await withTimeout(supabase.from('drafts').select('id').limit(1), 5000)

      if (error) {
        // Nothing works without the database, so an uptime monitor must see a failure.
        health.status = 'unhealthy'
        health.checks.database = { status: 'down' }
      } else {
        health.checks.database = { status: 'up' }
      }
    } catch {
      health.status = 'unhealthy'
      health.checks.database = { status: 'down' }
    }
  }

  const httpStatus = health.status === 'unhealthy' ? 503 : 200
  return NextResponse.json(health, {
    status: httpStatus,
    headers: {
      // Cache healthy responses briefly; never cache failures.
      'Cache-Control': health.status === 'healthy'
        ? 'public, s-maxage=30, stale-while-revalidate=60'
        : 'no-store',
    },
  })
}

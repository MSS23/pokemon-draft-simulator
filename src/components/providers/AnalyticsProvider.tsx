'use client'

import { useEffect, useRef } from 'react'
import { useUser } from '@clerk/nextjs'
import { analytics, initAnalytics, syncIdentity } from '@/lib/analytics'

// A Clerk account created this recently counts as a fresh sign-up.
const SIGN_UP_WINDOW_MS = 10 * 60 * 1000

/**
 * Initializes PostHog once Clerk has loaded and keeps the PostHog identity in
 * sync with Clerk: identify by Clerk user id only (no PII), reset on sign-out.
 * Renders children immediately — their analytics calls queue until init.
 */
export function AnalyticsProvider({ children }: { children: React.ReactNode }) {
  const { isLoaded, user } = useUser()
  // undefined = not initialized yet, so the first loaded render always inits (even signed out).
  const identifiedRef = useRef<string | null | undefined>(undefined)

  useEffect(() => {
    if (!isLoaded) return
    const userId = user?.id ?? null
    if (identifiedRef.current === userId) return
    const firstLoad = identifiedRef.current === undefined
    identifiedRef.current = userId

    // Both reconcile against PostHog's persisted id, not just this tab's ref, so
    // an identity left over from a session that expired while the site was
    // closed is reset. Init does it before the first pageview and queue flush.
    if (firstLoad) initAnalytics(userId)
    else syncIdentity(userId)

    if (userId) {
      const createdAt = user?.createdAt?.getTime()
      if (createdAt && Date.now() - createdAt < SIGN_UP_WINDOW_MS) {
        const provider = user?.externalAccounts?.[0]?.provider
        const method =
          provider === 'google' || provider === 'discord' ? provider : provider ? 'other' : 'email'
        analytics.userRegistered({ userId, method })
      }
    }
  }, [isLoaded, user])

  return <>{children}</>
}

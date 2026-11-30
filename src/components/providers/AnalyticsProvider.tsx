'use client'

import { useEffect, useRef } from 'react'
import { useUser } from '@clerk/nextjs'
import { analytics, identifyUser, initAnalytics, resetUser } from '@/lib/analytics'

// A Clerk account created this recently counts as a fresh sign-up.
const SIGN_UP_WINDOW_MS = 10 * 60 * 1000

/**
 * Initializes PostHog analytics on mount and keeps the PostHog identity in
 * sync with Clerk: identify by Clerk user id only (no PII), reset on sign-out.
 * Renders children immediately — analytics init is non-blocking.
 */
export function AnalyticsProvider({ children }: { children: React.ReactNode }) {
  const { isLoaded, user } = useUser()
  const identifiedRef = useRef<string | null>(null)

  useEffect(() => {
    initAnalytics()
  }, [])

  useEffect(() => {
    if (!isLoaded) return
    const userId = user?.id ?? null

    if (userId && identifiedRef.current !== userId) {
      identifyUser(userId)
      identifiedRef.current = userId

      const createdAt = user?.createdAt?.getTime()
      if (createdAt && Date.now() - createdAt < SIGN_UP_WINDOW_MS) {
        const provider = user?.externalAccounts?.[0]?.provider
        const method =
          provider === 'google' || provider === 'discord' ? provider : provider ? 'other' : 'email'
        analytics.userRegistered({ userId, method })
      }
    } else if (!userId && identifiedRef.current) {
      resetUser()
      identifiedRef.current = null
    }
  }, [isLoaded, user])

  return <>{children}</>
}

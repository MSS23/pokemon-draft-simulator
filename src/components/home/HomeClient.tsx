'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/contexts/AuthContext'

/** Signed-in users go to /dashboard; an overlay hides the marketing page meanwhile. */
export function HomeAuthRedirect() {
  const router = useRouter()
  const { user, loading } = useAuth()

  useEffect(() => {
    if (!loading && user) router.replace('/dashboard')
  }, [user, loading, router])

  if (loading || !user) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background" role="status" aria-label="Opening your dashboard">
      <div className="animate-spin rounded-full h-6 w-6 border-2 border-primary border-t-transparent" />
    </div>
  )
}

'use client'

// Auth-dependent and animated bits of the home page. The page itself is a
// server component so its headline and copy are in the initial HTML; these
// pieces swap in once Clerk loads and never block the content.

import { useEffect, useRef, type ReactNode } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { motion, useInView, type TargetAndTransition } from 'framer-motion'
import { Plus, Users, ArrowRight, LogIn, LayoutDashboard } from 'lucide-react'
import { Button } from '@/components/ui/button'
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

/** Start / Join CTAs. Plain links, so they work before (or without) Clerk. */
export function HomeCtas({ variant }: { variant: 'hero' | 'final' }) {
  const hero = variant === 'hero'
  return (
    <>
      <Button asChild size={hero ? 'xl' : 'lg'} variant="glow" className="rounded-2xl font-bold">
        <Link href="/create-draft">
          <Plus className="h-4 w-4 mr-1.5" />
          Start a Draft
          <ArrowRight className="h-4 w-4 ml-1" />
        </Link>
      </Button>
      <Button
        asChild
        size="lg"
        variant="outline"
        className={hero
          ? 'border-border text-muted-foreground bg-transparent hover:bg-foreground/5 hover:text-foreground hover:border-foreground/30 font-medium rounded-2xl'
          : 'rounded-2xl'}
      >
        <Link href="/join-draft">
          <Users className="h-4 w-4 mr-2" />
          Join a Draft
        </Link>
      </Button>
    </>
  )
}

/** "Already have an account? Sign in" while signed out or loading; dashboard link once signed in. */
export function HomeSignInLink() {
  const { user, loading } = useAuth()
  const signedIn = !loading && !!user
  return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground">
      {signedIn ? <LayoutDashboard className="h-3.5 w-3.5" /> : <LogIn className="h-3.5 w-3.5" />}
      <span>{signedIn ? 'Welcome back.' : 'Already have an account?'}</span>
      <Link
        href={signedIn ? '/dashboard' : '/sign-in'}
        className="text-foreground/80 hover:text-foreground font-medium transition-colors duration-150"
      >
        {signedIn ? 'Go to dashboard' : 'Sign in'}
      </Link>
    </div>
  )
}

const cardHover = {
  rest: { y: 0, scale: 1 },
  hover: { y: -4, scale: 1.01, transition: { duration: 0.25, ease: [0.34, 1.56, 0.64, 1] as const } },
}

/** Fades content in when scrolled into view (below-the-fold sections only). */
export function Reveal({
  children,
  className,
  from = { opacity: 0, y: 16 },
  delay = 0,
  duration = 0.5,
  hoverLift = false,
}: {
  children: ReactNode
  className?: string
  from?: TargetAndTransition
  delay?: number
  duration?: number
  hoverLift?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { once: true, margin: '-80px' })
  return (
    <motion.div
      ref={ref}
      initial={from}
      animate={inView ? { opacity: 1, x: 0, y: 0 } : {}}
      transition={{ delay, duration, ease: [0.25, 0.1, 0.25, 1] }}
      {...(hoverLift ? { variants: cardHover, whileHover: 'hover' } : {})}
      className={className}
    >
      {children}
    </motion.div>
  )
}

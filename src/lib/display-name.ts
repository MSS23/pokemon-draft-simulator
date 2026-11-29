/**
 * One display-name fallback for join, create and profile auto-create:
 * Clerk username, then first + last name, then email local-part, then 'Player'.
 * Never derived from the user id (a Clerk id slice reads as 'Player-user_3').
 */
export interface DisplayNameSource {
  username?: string | null
  firstName?: string | null
  lastName?: string | null
  email?: string | null
}

export function deriveDisplayName(src?: DisplayNameSource | null): string {
  const username = src?.username?.trim()
  if (username) return username
  const fullName = [src?.firstName, src?.lastName].map(s => s?.trim()).filter(Boolean).join(' ')
  if (fullName) return fullName
  const local = src?.email?.split('@')[0]?.trim()
  if (local) return local
  return 'Player'
}

/** The signed-in Clerk user in the browser (window.Clerk), as a DisplayNameSource. */
export function browserClerkNameSource(): DisplayNameSource | null {
  if (typeof window === 'undefined') return null
  type ClerkUserLike = {
    username?: string | null
    firstName?: string | null
    lastName?: string | null
    primaryEmailAddress?: { emailAddress?: string | null } | null
  }
  const u = (window as unknown as { Clerk?: { user?: ClerkUserLike | null } }).Clerk?.user
  if (!u) return null
  return { username: u.username, firstName: u.firstName, lastName: u.lastName, email: u.primaryEmailAddress?.emailAddress }
}

/** AuthContext's user (useAuth().user) as a DisplayNameSource. */
export function authUserNameSource(user?: {
  email?: string | null
  user_metadata?: Record<string, unknown>
} | null): DisplayNameSource | null {
  if (!user) return null
  const m = user.user_metadata ?? {}
  const str = (v: unknown) => (typeof v === 'string' ? v : null)
  return { username: str(m.username), firstName: str(m.first_name), lastName: str(m.last_name), email: user.email }
}

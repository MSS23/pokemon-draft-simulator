/**
 * Allow only same-origin relative paths ("/join-draft?code=ABC123") as a
 * post-auth redirect. Anything that could leave the site (absolute URLs,
 * protocol-relative "//evil.com", backslash tricks, schemes, control chars,
 * or any of those hidden behind percent-encoding) returns the fallback.
 */
export function sanitizeRedirect(raw: string | string[] | null | undefined, fallback: string): string {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return fallback

  // Decode repeatedly so "%2F%2Fevil.com" or "%252F%252F" cannot slip through.
  let decoded = value
  for (let i = 0; i < 5; i++) {
    let next: string
    try {
      next = decodeURIComponent(decoded)
    } catch {
      return fallback
    }
    if (next === decoded) break
    decoded = next
  }

  for (const candidate of [value, decoded]) {
    if (!candidate.startsWith('/')) return fallback
    // "//host" and "/\host" are protocol-relative in browsers.
    if (candidate[1] === '/' || candidate[1] === '\\') return fallback
    if (candidate.includes('\\')) return fallback
    if (/[\u0000-\u001f\u007f]/.test(candidate)) return fallback
  }

  // Final guard: resolving against a dummy origin must stay on that origin.
  try {
    const base = 'https://same-origin.invalid'
    const url = new URL(value, base)
    if (url.origin !== base) return fallback
  } catch {
    return fallback
  }

  return value
}

/** Where a league page goes when its league cannot be read: signed out, sign in and come back here; else the dashboard. */
export function unreadableLeagueHref(signedIn: boolean): string {
  if (signedIn) return '/dashboard'
  return `/sign-in?redirect_url=${encodeURIComponent(window.location.pathname + window.location.search)}`
}

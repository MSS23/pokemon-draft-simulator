/**
 * Analytics Service — PostHog Integration
 *
 * Typed event tracking for key user actions.
 * Only initializes when NEXT_PUBLIC_POSTHOG_KEY is set and the page is served
 * from the production domain (draftpokemon.com / www.draftpokemon.com).
 *
 * PRIVACY: the distinct id is the Clerk user id and nothing else. Event props
 * carry ids, counts and formats only — never emails, names, user-typed team
 * names or IPs. `track()` drops any prop whose key looks like PII as a backstop.
 * PostHog stores nothing on the device (no cookie, no consent prompt), as /privacy says: change both together.
 */

import type { PostHog } from 'posthog-js'
import { whenIdle } from '@/lib/when-idle'

export const DEFAULT_POSTHOG_HOST = 'https://eu.i.posthog.com'
const PRODUCTION_HOSTS = new Set(['draftpokemon.com', 'www.draftpokemon.com'])

type State = 'pending' | 'loading' | 'ready' | 'disabled'
let state: State = 'pending'
// 94 KB compressed, so it is fetched after the page is idle, and only where it is used.
let posthog: PostHog

// Calls made before PostHog runs (child effects run before the provider's
// effect, init waits for Clerk, and then posthog-js has to load) are queued and
// flushed on init, or discarded if analytics is disabled.
const MAX_QUEUE = 100
let queue: Array<() => void> = []

function run(fn: () => void) {
  if (state === 'disabled') return
  if (state === 'ready') {
    fn()
    return
  }
  if (queue.length < MAX_QUEUE) queue.push(fn)
}

/**
 * Call once Clerk has loaded, with the Clerk user id (null = signed out).
 * The persisted PostHog identity is reconciled before the initial pageview and
 * before queued events flush, so nothing goes out under an expired session's id.
 */
export function initAnalytics(userId: string | null) {
  if (state !== 'pending') return
  if (typeof window === 'undefined') return

  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST || DEFAULT_POSTHOG_HOST

  // Only on the production domain — no noise from localhost or preview deploys
  if (!key || !PRODUCTION_HOSTS.has(window.location.hostname)) {
    disable()
    return
  }

  state = 'loading'
  forgetStoredIdentity(key)
  whenIdle(() => {
    import('posthog-js').then((loaded) => {
      posthog = loaded.default
      start(key, host, userId)
    }).catch(disable) // blocked or offline
  })
}

function disable() {
  state = 'disabled'
  queue = []
}

function start(key: string, host: string, userId: string | null) {
  let reconciled = false
  const reconcileOnce = () => {
    if (reconciled) return
    reconciled = true
    try { reconcileIdentity(userId) } catch { /* analytics failure is non-fatal */ }
  }

  posthog.init(key, {
    // posthog-js runs `loaded` before capturing the initial pageview.
    loaded: reconcileOnce,
    api_host: host,
    person_profiles: 'identified_only',
    // App Router navigations are pushState; 'history_change' captures the
    // initial load plus every client navigation exactly once.
    capture_pageview: 'history_change',
    capture_pageleave: true,
    autocapture: false, // only track explicit events
    persistence: 'memory',
    disable_session_recording: true,
    before_send: (event) => event && withoutQueries(event),
    // IPs: posthog-js has no client switch; enable "Discard client IP data" in the PostHog project settings.
  })

  // posthog.init is synchronous: capture/identify work right away (posthog
  // buffers the network sends itself), so don't wait for the `loaded` callback.
  reconcileOnce() // in case `loaded` has not run yet; must precede the queue flush
  state = 'ready'
  const pending = queue
  queue = []
  for (const fn of pending) {
    try { fn() } catch { /* analytics failure is non-fatal */ }
  }
}

/** PostHog adds the page address and referrer to every event by itself: an address can hold a name after the `?`. */
function withoutQueries<T>(value: T): T {
  if (typeof value === 'string') return (/^https?:\/\//.test(value) ? value.replace(/[?#].*$/, '') : value) as T
  if (Array.isArray(value)) return value.map(withoutQueries) as T
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutQueries(v)])) as T
  }
  return value
}

/** Removes the id that versions before January 2027 kept in a cookie and localStorage. */
function forgetStoredIdentity(key: string) {
  const name = `ph_${key}_posthog`
  for (const domain of ['', '; domain=.draftpokemon.com']) document.cookie = `${name}=; path=/; max-age=0${domain}`
  try { window.localStorage.removeItem(name) } catch { /* storage blocked: nothing to remove */ }
}

/** Identify by Clerk user id only. Never pass email/name/username. */
export function identifyUser(userId: string) {
  if (!userId) return
  run(() => posthog.identify(userId))
}

export function resetUser() {
  run(() => posthog.reset())
}

/**
 * Reconcile PostHog's persisted identity with the current Clerk user (or null
 * when signed out). PostHog keeps the last identified id in storage, so a
 * session that expired while the site was closed would otherwise attribute
 * guest activity to the old account.
 */
export function syncIdentity(userId: string | null) {
  run(() => reconcileIdentity(userId))
}

function reconcileIdentity(userId: string | null) {
  const identified = posthog.get_property('$user_state') === 'identified'
  const current = posthog.get_distinct_id()
  if (identified && current !== userId) posthog.reset()
  if (userId && (!identified || current !== userId)) posthog.identify(userId)
}

// ============================================================================
// PII GUARD + ONCE-ONLY HELPER
// ============================================================================

const PII_KEY_PATTERN = /email|e_mail|name|phone|address|ip$|^ip|password|token/i
// Keys that match the pattern but are safe ids/enums.
const SAFE_KEYS = new Set(['pokemonName'])

export function sanitizeProps(properties: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(properties)) {
    if (PII_KEY_PATTERN.test(k) && !SAFE_KEYS.has(k)) continue
    clean[k] = v
  }
  return clean
}

/**
 * Returns true the first time `key` is seen on this browser, false after.
 * shortcut: localStorage-scoped, so a new device can repeat a "once" event;
 * move to a server-side flag if exact-once counts matter.
 */
export function claimOnce(key: string): boolean {
  try {
    const storageKey = `analytics:once:${key}`
    if (window.localStorage.getItem(storageKey)) return false
    window.localStorage.setItem(storageKey, '1')
    return true
  } catch {
    return false
  }
}

// ============================================================================
// TYPED EVENT TRACKING
// ============================================================================

export const analytics = {
  // Draft events
  draftCreated: (props: { draftId: string; format: string; draftType: string; teamCount: number }) =>
    track('draft_created', props),

  /** Once per draft per browser; a rejoin does not count again. */
  draftJoined: (props: { draftId: string; isHost: boolean; isGuest: boolean; asSpectator: boolean }) => {
    if (claimOnce(`draft_joined:${props.draftId}`)) track('draft_joined', props)
  },

  draftStarted: (props: { draftId: string; participantCount: number }) =>
    track('draft_started', props),

  /** Once per draft per user. */
  draftCompleted: (props: { draftId: string; userId: string; totalPicks: number; teamCount: number; isHost: boolean }) => {
    const { userId, ...rest } = props
    if (claimOnce(`draft_completed:${props.draftId}:${userId}`)) track('draft_completed', rest)
  },

  pickMade: (props: { draftId: string; pokemonId: string; round: number; cost: number }) =>
    track('pick_made', props),

  /** The user's first pick in a draft. Once per draft per user. */
  firstPick: (props: { draftId: string; userId: string; pokemonId: string; round: number; cost: number }) => {
    const { userId, ...rest } = props
    if (claimOnce(`first_pick:${props.draftId}:${userId}`)) track('first_pick', rest)
  },

  // Auction events
  bidPlaced: (props: { draftId: string; pokemonId: string; amount: number }) =>
    track('bid_placed', props),

  auctionWon: (props: { draftId: string; pokemonId: string; finalPrice: number }) =>
    track('auction_won', props),

  // League events
  leagueCreated: (props: { leagueId: string; teamCount: number }) =>
    track('league_created', props),

  matchRecorded: (props: { leagueId: string; matchId: string }) =>
    track('match_recorded', props),

  tradeProposed: (props: { leagueId: string }) =>
    track('trade_proposed', props),

  // Tournament events
  tournamentCreated: (props: { tournamentId: string; format: string }) =>
    track('tournament_created', props),

  // Auth events
  /** Once per Clerk account. */
  userRegistered: (props: { userId: string; method: 'email' | 'google' | 'discord' | 'other' }) => {
    if (claimOnce(`user_registered:${props.userId}`)) track('user_registered', { method: props.method })
  },

  userLoggedIn: (props: { method: 'email' | 'google' | 'discord' }) =>
    track('user_logged_in', props),

  // Invite funnel (room code only, never the inviter's name)
  /** Once per lookup of a room, signed in or out. */
  inviteViewed: (props: { roomCode: string; signedIn: boolean; status: string; full: boolean }) =>
    track('invite_viewed', props),

  /** Takes the error text only to pick a reason: the text can hold a team or user name and is never sent. */
  joinFailed: (props: { roomCode: string; error: string }) =>
    track('join_failed', { roomCode: props.roomCode, reason: joinFailureReason(props.error) }),

  inviteViewedSignedOut: (props: { roomCode: string }) =>
    track('invite_viewed_signed_out', props),

  inviteSignupClicked: (props: { roomCode: string; action: 'sign_up' | 'sign_in' }) =>
    track('invite_signup_clicked', props),

  inviteCopied: (props: { draftId: string; roomCode?: string; channel: 'link' | 'discord' | 'native_share' }) =>
    track('invite_copied', props),

  // Mock draft vs bots (/mock-draft; nothing is saved server-side)
  mockStarted: (props: { formatId: string; teams: number }) =>
    track('mock_started', props),

  mockCompleted: (props: { durationSec: number }) =>
    track('mock_completed', props),

  mockToRealClicked: () => track('mock_to_real_clicked', {}),

  // PWA events
  pwaInstalled: () => track('pwa_installed', {}),

  // Feature usage
  wishlistUsed: (props: { draftId: string; itemCount: number }) =>
    track('wishlist_used', props),

  autoPickTriggered: (props: { draftId: string }) =>
    track('auto_pick_triggered', props),
}

// Messages from /api/draft/join and the join form. Names come first in them, so match those two before the rest.
const JOIN_FAILURES: [RegExp, string][] = [
  [/^Team name ".*" is already taken/, 'team_name_taken'],
  [/^Username ".*" is already in/, 'display_name_taken'],
  [/^Team name/, 'team_name_invalid'],
  [/too many/i, 'rate_limited'],
  [/password/i, 'password'],
  [/already started/i, 'started'],
  [/no seat left/i, 'no_seat'],
  [/not found/i, 'not_found'],
  [/sign(ed)? in/i, 'signed_out'],
]

function joinFailureReason(message: string): string {
  return JOIN_FAILURES.find(([pattern]) => pattern.test(message))?.[1] ?? 'other'
}

function track(event: string, properties: Record<string, unknown>) {
  const clean = sanitizeProps(properties)
  // One lowercase roomCode joins the funnel together. draftId is a room code in some events and a UUID in others.
  const code = clean.roomCode || clean.draftId
  if (typeof code === 'string' && /^[a-z0-9]{6}$/i.test(code)) clean.roomCode = code.toLowerCase()
  run(() => posthog.capture(event, clean))
}

/** Test-only: reset module state between tests. */
export function __resetAnalyticsForTests() {
  state = 'pending'
  queue = []
}

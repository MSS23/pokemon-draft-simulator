import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const posthogMock = vi.hoisted(() => ({
  init: vi.fn(),
  capture: vi.fn(),
  identify: vi.fn(),
  reset: vi.fn(),
  get_property: vi.fn(),
  get_distinct_id: vi.fn(),
}))
vi.mock('posthog-js', () => ({ default: posthogMock }))

import {
  analytics,
  identifyUser,
  initAnalytics as initNow,
  resetUser,
  sanitizeProps,
  DEFAULT_POSTHOG_HOST,
  __resetAnalyticsForTests,
} from '@/lib/analytics'

function setHostname(hostname: string) {
  Object.defineProperty(window, 'location', {
    value: { ...window.location, hostname },
    writable: true,
    configurable: true,
  })
}

const originalLocation = window.location

/** posthog-js loads once the page is idle. */
async function initAnalytics(userId: string | null) {
  initNow(userId)
  await vi.runAllTimersAsync()
  await vi.dynamicImportSettled()
}

describe('analytics', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    __resetAnalyticsForTests()
    vi.clearAllMocks()
    // Default: fresh anonymous PostHog state.
    posthogMock.get_property.mockReturnValue('anonymous')
    posthogMock.get_distinct_id.mockReturnValue('anon-device-id')
    window.localStorage.clear()
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', 'phc_test')
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', '')
    setHostname('draftpokemon.com')
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    Object.defineProperty(window, 'location', { value: originalLocation, writable: true, configurable: true })
  })

  it('puts one lowercase roomCode on funnel events and never a UUID', async () => {
    await initAnalytics(null)
    analytics.inviteViewed({ roomCode: 'ABC123', signedIn: true, status: 'waiting', full: false })
    analytics.inviteCopied({ draftId: '11111111-1111-4111-8111-111111111111', roomCode: 'ABC123', channel: 'link' })
    analytics.draftJoined({ draftId: 'abc123', isHost: false, isGuest: false, asSpectator: false })
    analytics.draftStarted({ draftId: '11111111-1111-4111-8111-111111111111', participantCount: 2 })
    expect(posthogMock.capture.mock.calls.map(c => [c[0], c[1].roomCode])).toEqual([
      ['invite_viewed', 'abc123'], ['invite_copied', 'abc123'], ['draft_joined', 'abc123'], ['draft_started', undefined],
    ])
  })

  it.each([
    ['Team name "password not found" is already taken', 'team_name_taken'],
    ['Username "Ash" is already in this draft', 'display_name_taken'],
    ['Incorrect password.', 'password'],
    ['Too many password attempts. Try again in a minute.', 'rate_limited'],
    ['Draft room not found.', 'not_found'],
    ['This tournament has already started.', 'started'],
    ['boom Ash', 'other'],
  ])('sends a join_failed reason, never the message: %s', async (error, reason) => {
    await initAnalytics(null)
    analytics.joinFailed({ roomCode: 'ABC123', error })
    expect(posthogMock.capture).toHaveBeenCalledWith('join_failed', { roomCode: 'abc123', reason })
  })

  it('is a no-op without a key', async () => {
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_KEY', '')
    analytics.draftStarted({ draftId: 'abc123', participantCount: 4 })
    await initAnalytics(null)
    analytics.draftStarted({ draftId: 'abc123', participantCount: 4 })
    identifyUser('user_1')
    expect(posthogMock.init).not.toHaveBeenCalled()
    expect(posthogMock.capture).not.toHaveBeenCalled()
    expect(posthogMock.identify).not.toHaveBeenCalled()
  })

  it('does not init off the production domain', async () => {
    setHostname('localhost')
    await initAnalytics(null)
    expect(posthogMock.init).not.toHaveBeenCalled()
  })

  it('inits on www with the EU host and history_change pageviews', async () => {
    setHostname('www.draftpokemon.com')
    await initAnalytics(null)
    expect(posthogMock.init).toHaveBeenCalledTimes(1)
    const [, config] = posthogMock.init.mock.calls[0]
    expect(DEFAULT_POSTHOG_HOST).toBe('https://eu.i.posthog.com')
    expect(config.api_host).toBe('https://eu.i.posthog.com')
    expect(config.capture_pageview).toBe('history_change')
  })

  it('keeps no id on the device and removes the one older versions stored', async () => {
    window.localStorage.setItem('ph_phc_test_posthog', 'old')
    await initAnalytics(null)
    expect(posthogMock.init.mock.calls[0][1]).toMatchObject({ persistence: 'memory', disable_session_recording: true })
    expect(window.localStorage.getItem('ph_phc_test_posthog')).toBeNull()
  })

  it('sends page addresses without what follows the ?, where a name can be', async () => {
    await initAnalytics(null)
    const { before_send } = posthogMock.init.mock.calls[0][1]
    const url = 'https://www.draftpokemon.com/draft/abc123'
    expect(before_send({ event: '$pageview', properties: { $current_url: `${url}?userName=Ash`, $referrer: `${url}#Ash`, teams: 4 }, $set_once: { $initial_current_url: `${url}?teamName=Ash` } }))
      .toEqual({ event: '$pageview', properties: { $current_url: url, $referrer: url, teams: 4 }, $set_once: { $initial_current_url: url } })
    expect(before_send(null)).toBeNull()
  })

  it('queues events and identify made before init, then flushes them in order', async () => {
    identifyUser('user_1')
    analytics.draftStarted({ draftId: 'abc123', participantCount: 4 })
    expect(posthogMock.capture).not.toHaveBeenCalled()

    await initAnalytics(null)
    expect(posthogMock.identify).toHaveBeenCalledWith('user_1')
    expect(posthogMock.capture).toHaveBeenCalledWith('draft_started', { draftId: 'abc123', roomCode: 'abc123', participantCount: 4 })
    expect(posthogMock.identify.mock.invocationCallOrder[0]).toBeLessThan(
      posthogMock.capture.mock.invocationCallOrder[0],
    )
  })

  it('signed out with a persisted identified id: resets before flushing queued events', async () => {
    posthogMock.get_property.mockReturnValue('identified')
    posthogMock.get_distinct_id.mockReturnValue('user_old')
    analytics.draftStarted({ draftId: 'abc123', participantCount: 4 })

    await initAnalytics(null)
    expect(posthogMock.reset).toHaveBeenCalledTimes(1)
    expect(posthogMock.identify).not.toHaveBeenCalled()
    expect(posthogMock.reset.mock.invocationCallOrder[0]).toBeLessThan(
      posthogMock.capture.mock.invocationCallOrder[0],
    )
  })

  it('signed in as a different user than persisted: resets then identifies, once, in the loaded callback', async () => {
    posthogMock.get_property.mockReturnValue('identified')
    posthogMock.get_distinct_id.mockReturnValue('user_old')
    // Like posthog-js: `loaded` runs inside init, before the initial pageview.
    posthogMock.init.mockImplementationOnce((_key: string, config: { loaded: () => void }) => config.loaded())
    analytics.draftStarted({ draftId: 'abc123', participantCount: 4 })

    await initAnalytics('user_new')
    expect(posthogMock.reset).toHaveBeenCalledTimes(1)
    expect(posthogMock.identify).toHaveBeenCalledTimes(1)
    expect(posthogMock.identify).toHaveBeenCalledWith('user_new')
    expect(posthogMock.reset.mock.invocationCallOrder[0]).toBeLessThan(
      posthogMock.identify.mock.invocationCallOrder[0],
    )
    expect(posthogMock.identify.mock.invocationCallOrder[0]).toBeLessThan(
      posthogMock.capture.mock.invocationCallOrder[0],
    )
  })

  it('already identified as the same user: no reset, no re-identify', async () => {
    posthogMock.get_property.mockReturnValue('identified')
    posthogMock.get_distinct_id.mockReturnValue('user_1')
    await initAnalytics('user_1')
    expect(posthogMock.reset).not.toHaveBeenCalled()
    expect(posthogMock.identify).not.toHaveBeenCalled()
  })

  it('identifies with the user id only and resets on sign-out', async () => {
    await initAnalytics(null)
    identifyUser('user_1')
    expect(posthogMock.identify).toHaveBeenCalledWith('user_1')
    resetUser()
    expect(posthogMock.reset).toHaveBeenCalled()
  })

  it('drops PII-looking keys from props', async () => {
    expect(
      sanitizeProps({ draftId: 'a', email: 'x@y.z', teamName: 'Mine', userName: 'u', displayName: 'd', ip: '1.2.3.4', count: 2 }),
    ).toEqual({ draftId: 'a', count: 2 })
  })

  it('fires first_pick once per draft per user, without the user id in props', async () => {
    await initAnalytics(null)
    const pick = { draftId: 'abc123', userId: 'user_1', pokemonId: '25', round: 1, cost: 10 }
    analytics.firstPick(pick)
    analytics.firstPick({ ...pick, pokemonId: '6', round: 2 })
    analytics.firstPick({ ...pick, draftId: 'other1' })

    const firstPicks = posthogMock.capture.mock.calls.filter(([e]) => e === 'first_pick')
    expect(firstPicks).toHaveLength(2)
    expect(firstPicks[0][1]).toEqual({ draftId: 'abc123', roomCode: 'abc123', pokemonId: '25', round: 1, cost: 10 })
  })

  it('fires user_registered and draft_completed once', async () => {
    await initAnalytics(null)
    analytics.userRegistered({ userId: 'user_1', method: 'google' })
    analytics.userRegistered({ userId: 'user_1', method: 'google' })
    const done = { draftId: 'abc123', userId: 'user_1', totalPicks: 12, teamCount: 2, isHost: true }
    analytics.draftCompleted(done)
    analytics.draftCompleted(done)

    const events = posthogMock.capture.mock.calls.map(([e]) => e)
    expect(events.filter((e) => e === 'user_registered')).toHaveLength(1)
    expect(events.filter((e) => e === 'draft_completed')).toHaveLength(1)
    expect(posthogMock.capture).toHaveBeenCalledWith('user_registered', { method: 'google' })
  })

  it('keeps what happens while posthog-js loads', async () => {
    initNow(null)
    analytics.draftStarted({ draftId: 'abc123', participantCount: 4 })
    identifyUser('user_1')
    expect(posthogMock.init).not.toHaveBeenCalled()
    await vi.runAllTimersAsync()
    await vi.dynamicImportSettled()
    expect(posthogMock.init).toHaveBeenCalledTimes(1)
    expect(posthogMock.capture).toHaveBeenCalledTimes(1)
    expect(posthogMock.identify).toHaveBeenCalledWith('user_1')
  })
})

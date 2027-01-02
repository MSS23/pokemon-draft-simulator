import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { notify } from '@/lib/notifications'
import { useLatest } from '@/hooks/useLatest'
import { createLogger } from '@/lib/logger'
import { draftSounds } from '@/lib/draft-sounds'
import { announceAutoPick, pickFromTick } from '@/lib/auto-pick-notice'
import { calculatePickTimeRemaining } from '@/lib/draft-timer'
import {
  normalizeQuietHours,
  quietStatus,
  remainingTurnSeconds,
  turnDeadlineWithClock,
  turnTimeLimit,
  type QuietHours,
  type TurnClockState,
} from '@/lib/draft-clock'
import {
  getServerClockOffsetMs,
  isServerClockSynced,
  syncServerClockOffset,
  SERVER_CLOCK_MAX_AGE_MS,
} from '@/lib/server-clock'

const log = createLogger('useDraftTimers')

// Tick retries after the timer hits 0 (see handleAutoSkip).
const TICK_ATTEMPTS = 5
const TICK_RETRY_MS = 2000
// After the fast attempts, keep asking slowly (about 9 minutes in all, past the
// five-minute cron) so one unlucky server error never leaves the clock at 0:00.
const TICK_SLOW_ATTEMPTS = 36
const TICK_SLOW_RETRY_MS = 15000
// Without a trusted server time the countdown runs on the device clock (or an old estimate): ask again soon.
const CLOCK_RETRY_MS = 15000

export interface DraftTimersResult {
  pickTimeRemaining: number
  /** Same as pickTimeRemaining (seconds left; frozen during quiet hours). */
  remainingSec: number
  /** True while the night pause holds the clock. */
  isQuietPaused: boolean
  /** When the night pause ends (ISO), while isQuietPaused. */
  quietResumesAt: string | null
  /** The team on the clock is on the shorter skip-penalty limit. */
  isPenaltyTurn: boolean
  /** Limit for this turn in seconds (penalty or normal; 0 = untimed). */
  turnLimitSec: number
  /** When this turn times out (ISO, quiet hours excluded), or null. */
  turnDeadlineAt: string | null
  handleAutoSkip: () => Promise<void>
}

interface UseDraftTimersParams {
  turnStartedAt?: string
  timeLimit: number
  isDrafting: boolean
  /** While paused: the frozen clock to show instead of 00:00. */
  pausedRemainingSeconds?: number
  isUserTurn: boolean
  /** An auction lot is live: the nomination clock runs on (it still ticks the server) but makes no sound. */
  muted?: boolean
  draftId?: string
  /** Whose personal auto-pick notice this is, and the names for everyone else's. */
  viewerTeamId?: string | null
  teams?: ReadonlyArray<{ id: string; name: string }>
  roomCode: string
  /** settings.quietHours: the clock stops during this daily window. */
  quietHours?: QuietHours | null
  /** settings.skipPenaltySeconds. */
  skipPenaltySeconds?: number
  /** teams.timeout_penalty_pending of the team on the clock. */
  penaltyPending?: boolean
  /**
   * drafts.settings (or just its turnClockSegments / turnResumedAt /
   * turnPausedAt). Needed so a paused-and-resumed turn keeps the time it had
   * with quiet hours and penalty limits applied.
   */
  turnClock?: TurnClockState | null
}

export function useDraftTimers({
  turnStartedAt,
  timeLimit,
  isDrafting,
  pausedRemainingSeconds,
  isUserTurn,
  muted = false,
  draftId,
  viewerTeamId,
  teams,
  roomCode,
  quietHours: quietHoursInput,
  skipPenaltySeconds = 0,
  penaltyPending = false,
  turnClock: turnClockInput,
}: UseDraftTimersParams): DraftTimersResult {
  // Stable identity for the effect below (settings objects change every render).
  const clockKey = JSON.stringify([
    turnClockInput?.turnClockSegments ?? null,
    turnClockInput?.turnResumedAt ?? null,
    turnClockInput?.turnPausedAt ?? null,
  ])
  const turnClock = useMemo<TurnClockState | null>(() => {
    const [turnClockSegments, turnResumedAt, turnPausedAt] = JSON.parse(clockKey) as unknown[]
    return turnClockSegments || turnResumedAt || turnPausedAt ? { turnClockSegments, turnResumedAt, turnPausedAt } : null
  }, [clockKey])
  // Same limit and quiet-hours rule as the server tick (src/lib/draft-clock.ts).
  const isPenaltyTurn = timeLimit > 0 && penaltyPending && skipPenaltySeconds > 0
  const turnLimit = turnTimeLimit({ timeLimit, skipPenaltySeconds }, penaltyPending)
  const quietStart = quietHoursInput?.start
  const quietEnd = quietHoursInput?.end
  const quietZone = quietHoursInput?.timeZone
  const quietHours = useMemo(
    () => normalizeQuietHours(quietStart ? { start: quietStart, end: quietEnd, timeZone: quietZone } : null),
    [quietStart, quietEnd, quietZone],
  )
  const [serverClockOffsetMs, setServerClockOffsetMs] = useState(getServerClockOffsetMs)
  const [pickTimeRemaining, setPickTimeRemaining] = useState(() =>
    calculatePickTimeRemaining({ turnStartedAt, timeLimitSeconds: turnLimit }),
  )
  const [quiet, setQuiet] = useState<{ isQuiet: boolean; resumesAt: string | null }>({ isQuiet: false, resumesAt: null })

  // Pick timer countdown effect
  useEffect(() => {
    if (!isDrafting || !turnStartedAt || turnLimit <= 0) {
      // Paused with server clock state: the frozen value honours quiet hours and penalty limits.
      const frozen = !isDrafting && turnStartedAt && turnLimit > 0 && turnClock?.turnPausedAt
        ? remainingTurnSeconds(turnStartedAt, turnLimit, Date.now() + serverClockOffsetMs, quietHours, turnClock)
        : undefined
      setPickTimeRemaining(frozen ?? (!isDrafting && pausedRemainingSeconds !== undefined ? pausedRemainingSeconds : 0))
      setQuiet({ isQuiet: false, resumesAt: null })
      return
    }

    const tick = () => {
      const now = Date.now() + serverClockOffsetMs
      setPickTimeRemaining(remainingTurnSeconds(turnStartedAt, turnLimit, now, quietHours, turnClock))
      const status = quietStatus(now, quietHours)
      const resumesAt = status.resumesAt ? status.resumesAt.toISOString() : null
      setQuiet(prev => (prev.isQuiet === status.isQuiet && prev.resumesAt === resumesAt ? prev : { isQuiet: status.isQuiet, resumesAt }))
    }

    // Each timeout aims at the next whole second before the deadline, so the clock turns over with
    // everyone else's instead of up to a second late. Browsers stop timers in a hidden page or a
    // locked phone: the two listeners correct the clock the moment it is looked at again.
    const deadline = turnDeadlineWithClock(turnStartedAt, turnLimit, quietHours, turnClock)?.getTime() ?? 0
    let timeout: ReturnType<typeof setTimeout>
    const run = () => {
      clearTimeout(timeout)
      tick()
      const left = deadline - Date.now() - serverClockOffsetMs
      timeout = setTimeout(run, left > 0 ? (left % 1000) + 10 : 1000)
    }
    const wake = () => { if (document.visibilityState === 'visible') run() }

    run()
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('pageshow', wake)

    return () => {
      clearTimeout(timeout)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('pageshow', wake)
    }
  }, [turnStartedAt, turnLimit, isDrafting, pausedRemainingSeconds, serverClockOffsetMs, quietHours, turnClock])

  const turnDeadlineAt = useMemo(() => {
    if (!turnStartedAt || turnLimit <= 0) return null
    return turnDeadlineWithClock(turnStartedAt, turnLimit, quietHours, turnClock)?.toISOString() ?? null
  }, [turnStartedAt, turnLimit, quietHours, turnClock])

  // Timer sound effects
  const lastSoundTimeRef = useRef<number | null>(null)
  useEffect(() => {
    if (muted || !isDrafting || timeLimit <= 0 || pickTimeRemaining <= 0) {
      lastSoundTimeRef.current = null
      return
    }

    // Buzzer at 0 is handled by the auto-skip effect (pickTimeRemaining === 0)
    // Play tick at 30s
    if (pickTimeRemaining === 30 && lastSoundTimeRef.current !== 30) {
      lastSoundTimeRef.current = 30
      draftSounds.play('tick')
    }
    // Play rapid-tick every second under 10s
    else if (pickTimeRemaining <= 10 && pickTimeRemaining > 0) {
      if (lastSoundTimeRef.current !== pickTimeRemaining) {
        lastSoundTimeRef.current = pickTimeRemaining
        draftSounds.play('rapid-tick')
      }
    }
  }, [pickTimeRemaining, isDrafting, timeLimit, muted])

  // Buzzer when timer hits 0
  const buzzerFiredRef = useRef(false)
  useEffect(() => {
    if (!isDrafting || timeLimit <= 0) {
      buzzerFiredRef.current = false
      return
    }
    // Counts as fired: a lot closing before the next turn arrives must not buzz for the old clock.
    if (muted) {
      buzzerFiredRef.current = true
      return
    }
    if (pickTimeRemaining === 0 && !buzzerFiredRef.current) {
      buzzerFiredRef.current = true
      draftSounds.play('buzzer')
    }
    if (pickTimeRemaining > 0) {
      buzzerFiredRef.current = false
    }
  }, [pickTimeRemaining, isDrafting, timeLimit, muted])

  // Server time synchronization — shared, cached page-wide (see server-clock.ts)
  // so the whole draft page makes one /api/time call per 5 minutes, not one per
  // hook per auction change.
  useEffect(() => {
    if (!roomCode) return
    let cancelled = false
    let retry: ReturnType<typeof setTimeout> | undefined

    const syncTime = async (force = false) => {
      const offset = await syncServerClockOffset({ force })
      if (cancelled) return
      setServerClockOffsetMs(offset)
      clearTimeout(retry)
      if (!isServerClockSynced()) retry = setTimeout(() => void syncTime(true), CLOCK_RETRY_MS)
    }

    // The device clock may have been corrected while the page was hidden or the phone locked.
    const wake = () => { if (document.visibilityState === 'visible') void syncTime(true) }

    void syncTime()
    const interval = setInterval(() => void syncTime(), SERVER_CLOCK_MAX_AGE_MS)
    document.addEventListener('visibilitychange', wake)
    return () => {
      cancelled = true
      clearTimeout(retry)
      clearInterval(interval)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [roomCode])

  // Auto-skip logic.
  //
  // Turn-timeout progression is SERVER-AUTHORITATIVE: any connected client that
  // sees the timer hit 0 POSTs to /api/draft/[id]/tick, which runs the auto-pick
  // /skip on the server (service role, idempotent). This replaces the old
  // client-side AutoSkipService path, which could no longer work anyway — a
  // non-owner client cannot pick for an absent player under the hardened
  // make_draft_pick / RLS. The Vercel cron backstop covers the all-tabs-closed
  // case. Concurrent client ticks are harmless (the server no-ops all but one).
  const autoSkipRunRef = useRef<object | null>(null)
  const turnStartedAtRef = useLatest(turnStartedAt)
  const audienceRef = useLatest({ viewerTeamId, teams })
  const handleAutoSkip = useCallback(async () => {
    if (!draftId || timeLimit <= 0) return
    if (autoSkipRunRef.current) return
    const run = autoSkipRunRef.current = {}
    const turn = turnStartedAtRef.current
    const expired = () => autoSkipRunRef.current === run && turnStartedAtRef.current === turn

    try {
      // One POST can miss: the client clock may be slightly ahead (not_expired),
      // the server may be inside its error grace, or the request may fail.
      // Retry while this is still the same turn so the clock never sits at 0:00
      // waiting for the five-minute cron.
      for (let attempt = 0; attempt < TICK_ATTEMPTS + TICK_SLOW_ATTEMPTS && expired(); attempt++) {
        if (attempt > 0) await new Promise(resolve => setTimeout(resolve, attempt < TICK_ATTEMPTS ? TICK_RETRY_MS : TICK_SLOW_RETRY_MS))
        if (!expired()) break
        log.info('Timer expired — requesting server tick', { draftId, attempt })
        try {
          const res = await fetch(`/api/draft/${draftId}/tick`, { method: 'POST' })
          // 401/403/404 (spectator, viewer, gone) will not change: stop. Retry 5xx only.
          if (!res.ok) { if (res.status < 500) break; continue }
          const result = (await res.json()) as Parameters<typeof pickFromTick>[0]
          if (result.action === 'auto_picked') {
            // Whose pick it was comes from the reply, not from whose turn this client thinks it is.
            const pick = pickFromTick(result)
            const { viewerTeamId, teams } = audienceRef.current
            if (pick) announceAutoPick(pick, { viewerTeamId, teamName: teams?.find(t => t.id === pick.teamId)?.name })
            break
          }
          if (result.action === 'skipped') {
            notify.warning('Turn Skipped', 'A turn was skipped due to inactivity', { duration: 5000 })
            break
          }
          if (result.action === 'not_active') break
        } catch (err) {
          log.info('Auto-skip tick failed, retrying:', err)
        }
      }
      // The resulting state change propagates via the realtime subscription.
    } finally {
      if (autoSkipRunRef.current === run) autoSkipRunRef.current = null
    }
  }, [draftId, timeLimit, turnStartedAtRef, audienceRef])

  // Auto-skip effect: ANY connected client can trigger the skip when the timer hits 0.
  const autoSkipTimerRef = useRef<NodeJS.Timeout | null>(null)
  const expiredTurnHandledRef = useRef<string | null>(null)
  useEffect(() => {
    if (autoSkipTimerRef.current) {
      clearTimeout(autoSkipTimerRef.current)
      autoSkipTimerRef.current = null
    }

    if (!isDrafting || timeLimit <= 0 || !turnStartedAt) return
    if (pickTimeRemaining > 0) {
      // Time left again (the clock was corrected): stop asking, and ask anew at the real end.
      expiredTurnHandledRef.current = null
      autoSkipRunRef.current = null
      return
    }
    if (expiredTurnHandledRef.current === turnStartedAt) return

    // COST: every connected client used to POST within 1–3s of expiry, so a
    // timed-out turn cost one function invocation per participant. The realtime
    // turn_started_at update cancels this timer (cleanup below), so giving
    // non-turn clients a wider, later window means the on-turn client (or the
    // first of the others) advances the draft and the rest never fire. The
    // five-minute cron remains the backstop if nobody is connected.
    const delay = isUserTurn ? 500 : 2500 + Math.random() * 4000

    autoSkipTimerRef.current = setTimeout(() => {
      // Marked only when the tick is really sent: a new turn renders once with
      // the previous turn's 0 remaining, and marking it then would mean this
      // client never ticks at the real expiry.
      expiredTurnHandledRef.current = turnStartedAt
      handleAutoSkip()
    }, delay)

    return () => {
      if (autoSkipTimerRef.current) {
        clearTimeout(autoSkipTimerRef.current)
        autoSkipTimerRef.current = null
      }
    }
  }, [pickTimeRemaining, isDrafting, timeLimit, isUserTurn, handleAutoSkip, turnStartedAt])

  return {
    pickTimeRemaining,
    remainingSec: pickTimeRemaining,
    isQuietPaused: quiet.isQuiet,
    quietResumesAt: quiet.resumesAt,
    isPenaltyTurn,
    turnLimitSec: turnLimit,
    turnDeadlineAt,
    handleAutoSkip,
  }
}

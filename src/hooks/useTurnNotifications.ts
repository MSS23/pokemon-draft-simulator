import { useEffect, useRef, useState } from 'react'
import { draftSounds } from '@/lib/draft-sounds'
import { notify } from '@/lib/notifications'
import { createLogger } from '@/lib/logger'
import { isPushOn, remainingLabel, requestNotificationPermission, showTurnReminder } from '@/lib/push-notifications'

const log = createLogger('UseTurnNotifications')

interface TurnNotificationOptions {
  isUserTurn: boolean
  pickTimeRemaining: number
  draftStatus: 'waiting' | 'drafting' | 'completed' | 'paused'
  enableBrowserNotifications?: boolean
  warningThreshold?: number // Seconds before auto-skip to show warning
  onAutoSkip?: () => void
  isConnected?: boolean // Only auto-skip if connected to prevent auto-skip during connection issues
  currentTurn?: number // Current turn number to detect draft start
  draftName?: string // Draft display name for push notifications
  roomCode?: string // Room code for push notifications
  muted?: boolean
  timeLimit?: number // Total time limit per pick (seconds)
}

/**
 * Hook for managing turn notifications including browser notifications and AFK warnings
 */
export function useTurnNotifications({
  isUserTurn,
  pickTimeRemaining,
  draftStatus,
  enableBrowserNotifications = true,
  warningThreshold = 10,
  onAutoSkip,
  isConnected = true,
  currentTurn,
  draftName = 'Pokemon Draft',
  roomCode = '',
  muted = false,
  timeLimit
}: TurnNotificationOptions) {
  const [browserNotificationPermission, setBrowserNotificationPermission] = useState<NotificationPermission>('default')
  const sent = useRef({ turn: '', threshold: Infinity })
  const close = useRef<(() => void) | undefined>(undefined)
  useEffect(() => {
    if (typeof Notification !== 'undefined') setBrowserNotificationPermission(Notification.permission)
  }, [])

  const active = isUserTurn && draftStatus === 'drafting' && isConnected && !muted &&
    (pickTimeRemaining > 0 || timeLimit === 0)
  useEffect(() => () => {
    close.current?.()
    close.current = undefined
  }, [active, currentTurn, roomCode, enableBrowserNotifications])

  useEffect(() => {
    if (!active) return
    const turn = roomCode + '/' + currentTurn
    // The clock updates in a separate effect after the turn changes. Let
    // that render settle before consuming this turn's first reminder.
    const id = setTimeout(() => {
      const left = Math.ceil(pickTimeRemaining)
      const threshold = left > 0 && left <= warningThreshold ? warningThreshold
        : left > 0 && left <= 600 && (timeLimit ?? 0) > 600 ? 600 : Infinity
      const first = sent.current.turn !== turn
      if (!first && threshold >= sent.current.threshold) return
      sent.current = { turn, threshold }
      const message = left > 0 ? remainingLabel(left) + ' left to make your pick.' : 'You are on the clock.'
      if (threshold === 600) draftSounds.play('tick')
      if (threshold !== Infinity) notify.warning('Time running out', message, { duration: 5000 })
      close.current?.()
      // The push already said that the turn began; the time warnings are this page's own.
      if (enableBrowserNotifications && !document.hasFocus()) {
        let over = false
        let closeShown: (() => void) | undefined
        close.current = () => { over = true; closeShown?.() }
        void (threshold === Infinity ? isPushOn() : Promise.resolve(false)).then(pushed => {
          if (!pushed && !over) closeShown = showTurnReminder(roomCode, draftName + ' · Your pick', message, left)
        })
      }
    }, 100)
    return () => clearTimeout(id)
  }, [active, currentTurn, draftName, enableBrowserNotifications, pickTimeRemaining, roomCode, timeLimit, warningThreshold])

  // Handle auto-skip when time expires with grace period for disconnected users
  useEffect(() => {
    if (!isUserTurn || draftStatus !== 'drafting') return

    // CRITICAL: Never auto-skip turn 1 - always give players time to load
    // This prevents the race condition where the draft starts and immediately skips before anyone can act
    const isDraftStart = currentTurn === 1
    if (isDraftStart) {
      log.info('Turn 1 - auto-skip disabled to prevent race condition')
      return
    }

    // Timer has expired
    if (pickTimeRemaining === 0) {
      // If connected, skip immediately
      if (isConnected) {
        onAutoSkip?.()
        return
      }

      // If disconnected, we're at the start of grace period
      // Auto-skip will trigger when pickTimeRemaining <= -GRACE_PERIOD_SECONDS
      // This is handled below
    }

    // Handle grace period for disconnected users
    if (pickTimeRemaining < 0 && !isConnected) {
      const GRACE_PERIOD_SECONDS = 30 // 30-second grace period
      const gracePeriodExpired = pickTimeRemaining <= -GRACE_PERIOD_SECONDS

      if (gracePeriodExpired) {
        // Grace period has expired, auto-skip even though disconnected
        onAutoSkip?.()

        // Notify user that turn was skipped due to disconnect
        notify.warning(
          'Turn Skipped',
          'You were disconnected and the grace period expired',
          { duration: 6000 }
        )
      }
    }
  }, [isUserTurn, pickTimeRemaining, draftStatus, onAutoSkip, isConnected, currentTurn])

  return {
    browserNotificationPermission,
    requestBrowserNotificationPermission: async () => {
      const permission = await requestNotificationPermission()
      if (permission === 'unsupported') return 'denied'
      setBrowserNotificationPermission(permission)
      return permission
    }
  }
}

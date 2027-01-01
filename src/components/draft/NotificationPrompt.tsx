'use client'

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Bell, X } from 'lucide-react'
import { getNotificationPermission, getPushState, isPushOn, requestNotificationPermission, turnOffPush, turnOnPush, type NotificationPermissionState, type PushState } from '@/lib/push-notifications'

const PUSH_TEXT: Record<PushState, string> = {
  on: 'This device also gets an alert when it is your pick, even with this page closed or your phone locked.',
  off: 'Get an alert on this device when it is your pick, even with this page closed or your phone locked.',
  denied: 'Notifications are blocked for this site. To get alerts with this page closed, allow them in your browser settings and reload.',
  'home-screen': 'On iPhone and iPad, alerts with this page closed work only from the Home Screen: tap Share, then Add to Home Screen, open DraftPokemon from there and sign in.',
}

/** Alerts outside this page. The browser is asked for its permission only from a tap. */
export function NotificationPrompt({ userId }: { userId?: string }) {
  const [permission, setPermission] = useState<NotificationPermissionState>('unsupported')
  const [dismissed, setDismissed] = useState(false)
  // undefined = not known yet, null = this server or browser has no push: the background reminder is all there is.
  const [push, setPush] = useState<PushState | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setPermission(getNotificationPermission())
    // Check if user previously dismissed
    const wasDismissed = sessionStorage.getItem('notification-prompt-dismissed')
    if (wasDismissed) setDismissed(true)
  }, [])

  useEffect(() => {
    let live = true
    setPush(userId ? undefined : null)
    if (userId) {
      void getPushState(userId).then((state) => {
        if (!live) return
        setPush(state)
        if (state === 'on') void turnOnPush(userId, { refresh: true }).catch(() => {}) // still on with the old address
      })
    }
    return () => { live = false }
  }, [userId])

  // Another tab may have turned it off.
  useEffect(() => {
    if (push !== 'on') return
    const check = () => void isPushOn().then(on => { if (!on) setPush('off') })
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [push])

  if (push === undefined) return null

  if (push && userId) {
    const change = async (on: boolean) => {
      setBusy(true)
      setFailed(false)
      try {
        // First, straight from the tap: Safari refuses to ask later.
        if (!on) await turnOffPush()
        else if (await requestNotificationPermission() === 'granted') await turnOnPush(userId)
      } catch {
        setFailed(true)
      }
      setPush(await getPushState(userId))
      setBusy(false)
    }
    return (
      <div className="flex items-center gap-3 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm" data-testid="push-alerts">
        <Bell className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <p className="min-w-0 flex-1 text-muted-foreground" role="status">
          {failed && <span className="block font-medium text-foreground">That did not work. Try again.</span>}
          {PUSH_TEXT[push]}
        </p>
        {(push === 'on' || push === 'off') && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void change(push === 'off')} className="h-11 shrink-0 text-sm">
            {push === 'on' ? 'Turn off' : 'Turn on'}
          </Button>
        )}
      </div>
    )
  }

  if (dismissed || permission === 'granted' || permission === 'unsupported') {
    return null
  }

  if (permission === 'denied') {
    return null // Can't ask again
  }

  const handleEnable = async () => {
    const result = await requestNotificationPermission()
    setPermission(result)
  }

  const handleDismiss = () => {
    setDismissed(true)
    sessionStorage.setItem('notification-prompt-dismissed', 'true')
  }

  return (
    <div className="flex items-center gap-3 p-3 rounded-lg bg-primary/5 border border-primary/20 text-sm">
      <Bell className="h-4 w-4 text-primary flex-shrink-0" aria-hidden="true" />
      <span className="flex-1 text-muted-foreground">
        Get turn and time-left alerts while this room stays open in the background.
      </span>
      <Button size="sm" variant="outline" onClick={handleEnable} className="h-11 text-sm">
        Enable
      </Button>
      <button
        onClick={handleDismiss}
        className="grid size-11 shrink-0 place-items-center text-muted-foreground hover:text-foreground"
        aria-label="Dismiss notification prompt"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

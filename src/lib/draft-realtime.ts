/**
 * Draft Real-Time Manager
 *
 * A unified, robust subscription manager for draft real-time updates.
 * Features:
 * - Single channel for all draft-related events
 * - Exponential backoff reconnection
 * - Supabase Presence for online status
 * - Event deduplication
 * - Proper cleanup with AbortController
 */

import { RealtimeChannel, RealtimePostgresChangesPayload } from '@supabase/supabase-js'
import { supabase, prepareRealtimeAuth } from './supabase'
import { createLogger } from '@/lib/logger'

const log = createLogger('DraftRealtime')

// ============================================
// Types
// ============================================

export type ConnectionStatus =
  | { status: 'disconnected' }
  | { status: 'connecting' }
  | { status: 'connected' }
  | { status: 'reconnecting'; attempt: number }
  | { status: 'failed'; error: string }

export type DraftEventType = 'INSERT' | 'UPDATE' | 'DELETE' | '*'

export interface DraftEvent {
  table: 'drafts' | 'teams' | 'picks' | 'participants' | 'auctions'
  eventType: DraftEventType
  data: Record<string, unknown>
  oldData?: Record<string, unknown>
  timestamp: number
}

export interface PresenceState {
  onlineUsers: Set<string>
  userPresence: Map<string, { online_at: number; user_id: string }>
}

export interface DraftRealtimeCallbacks {
  onDraftEvent: (event: DraftEvent) => void
  onConnectionChange: (status: ConnectionStatus) => void
  onPresenceChange?: (presence: PresenceState) => void
  onError?: (error: Error) => void
  /**
   * Fired after a RE-subscribe (reconnect), not the first connect. Any draft
   * events that occurred while the socket was down are lost, so the consumer
   * must refetch full state to catch up.
   */
  onResync?: () => void
}

// ============================================
// DraftRealtimeManager Class
// ============================================

export class DraftRealtimeManager {
  private channel: RealtimeChannel | null = null
  private abortController: AbortController
  private reconnectAttempts = 0
  private maxReconnectAttempts = 10
  private baseReconnectDelay = 1000
  private maxReconnectDelay = 30000
  private isSubscribed = false
  private hasConnectedBefore = false // Distinguishes first connect from reconnects
  private lastEventIds = new Map<string, number>() // For deduplication
  // Event IDs already include record id + updated_at, so the window only needs to
  // suppress true echoes from Supabase's realtime layer (typically <500ms).
  // 3s was over-conservative and could mask legitimate fast-fire updates.
  private eventDedupeWindow = 800
  private presenceState: PresenceState = {
    onlineUsers: new Set(),
    userPresence: new Map()
  }
  private beforeUnloadHandler: (() => void) | null = null
  private failed = false
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private wakeHandler: (() => void) | null = null

  constructor(
    private draftId: string,
    private userId: string,
    private callbacks: DraftRealtimeCallbacks
  ) {
    this.abortController = new AbortController()
  }

  /**
   * Subscribe to all draft-related real-time events
   */
  async subscribe(): Promise<void> {
    if (this.abortController.signal.aborted) {
      log.info('Subscription aborted before start')
      return
    }

    this.callbacks.onConnectionChange({ status: 'connecting' })
    this.addWakeListeners()

    try {
      // Re-arm Realtime auth before joining a private topic. A signed-in user
      // whose Clerk token mint failed would join as anon and be refused, so
      // retry with backoff (re-mints each attempt) instead of subscribing.
      const { token, signedIn } = await prepareRealtimeAuth()
      if (this.abortController.signal.aborted) return
      if (signedIn && !token) {
        throw new Error('Realtime auth token unavailable')
      }

      // Create a single channel for all draft events.
      // private: true gates this topic via the realtime.messages RLS policies
      // added in migration 029_realtime_channel_privacy — only participants
      // of this draft can subscribe / broadcast.
      this.channel = supabase.channel(`draft:${this.draftId}`, {
        config: {
          presence: { key: this.userId },
          broadcast: { self: false },
          private: true
        }
      })

      // Subscribe to postgres changes for each table
      this.channel
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'drafts',
            filter: `id=eq.${this.draftId}`
          },
          (payload) => this.handlePostgresEvent('drafts', payload)
        )
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'teams',
            filter: `draft_id=eq.${this.draftId}`
          },
          (payload) => this.handlePostgresEvent('teams', payload)
        )
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'picks',
            filter: `draft_id=eq.${this.draftId}`
          },
          (payload) => this.handlePostgresEvent('picks', payload)
        )
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'participants',
            filter: `draft_id=eq.${this.draftId}`
          },
          (payload) => this.handlePostgresEvent('participants', payload)
        )
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'auctions',
            filter: `draft_id=eq.${this.draftId}`
          },
          (payload) => this.handlePostgresEvent('auctions', payload)
        )
        // Presence events
        .on('presence', { event: 'sync' }, () => this.handlePresenceSync())
        .on('presence', { event: 'join' }, ({ key, newPresences }) =>
          this.handlePresenceJoin(key, newPresences)
        )
        .on('presence', { event: 'leave' }, ({ key, leftPresences }) =>
          this.handlePresenceLeave(key, leftPresences)
        )
        // Broadcast events (for draft deletion, etc.)
        .on('broadcast', { event: 'draft_deleted' }, (payload) =>
          this.handleBroadcast('draft_deleted', payload)
        )
        // SUPA-04: Listen for pick_made broadcast events
        // These are sent by draft-picks-service after a successful DB insert.
        // Belt-and-suspenders: if broadcast fails, postgres_changes for picks still fires.
        .on('broadcast', { event: 'pick_made' }, (payload) => {
          log.info('[SUPA-04] Received pick_made broadcast')
          this.handleBroadcast('pick_made', payload.payload)
        })
        // SUPA-04: Listen for bid_placed broadcast events
        .on('broadcast', { event: 'bid_placed' }, (payload) => {
          log.info('[SUPA-04] Received bid_placed broadcast')
          this.handleBroadcast('bid_placed', payload.payload)
        })

      // RATE-05: Guard against channel accumulation on re-navigation.
      // Supabase free tier supports 200 concurrent connections; enforce a per-page limit.
      if (typeof window !== 'undefined') {
        const activeChannels = supabase.getChannels()
        // supabase-js stores topics as 'realtime:<name>'.
        const name = (ch: { topic: string }) => ch.topic.replace(/^realtime:/, '')
        const draftChannels = activeChannels.filter(ch =>
          name(ch).startsWith('draft:') || name(ch).startsWith('wishlist_') || name(ch).startsWith('chat:')
        )
        if (draftChannels.length >= 5) {
          // Clean up stale channels (not the one we just created) before subscribing
          log.warn(`[RATE-05] Channel count ${draftChannels.length} exceeds threshold. Cleaning up stale channels before subscribing.`)
          const staleChannels = draftChannels.filter(ch =>
            name(ch) !== `draft:${this.draftId}` &&
            name(ch) !== `wishlist_${this.draftId}` &&
            name(ch) !== `chat:${this.draftId}`
          )
          for (const stale of staleChannels) {
            try {
              await stale.unsubscribe()
              supabase.removeChannel(stale)
              log.info(`[RATE-05] Removed stale channel: ${stale.topic}`)
            } catch (err) {
              log.warn(`[RATE-05] Failed to remove stale channel ${stale.topic}:`, err)
            }
          }
        }
      }

      // Subscribe to channel
      const channel = this.channel
      channel.subscribe(async (status) => {
        if (this.abortController.signal.aborted) return
        // reconnect() unsubscribes the old channel, which reports CLOSED after
        // the new one is already connecting; ignore the stale channel.
        if (this.channel !== channel) return

        log.info('Channel status:', status)

        if (status === 'SUBSCRIBED') {
          this.isSubscribed = true
          this.reconnectAttempts = 0
          this.callbacks.onConnectionChange({ status: 'connected' })

          // Rows written between the page's initial state fetch and this
          // subscription (first subscribe takes ~5s after load; a reconnect
          // can miss a whole outage) are never delivered — always resync once
          // subscribed. Short delay covers the gap until Walrus confirms
          // ("Subscribed to PostgreSQL" arrives ~250ms after SUBSCRIBED).
          log.info(this.hasConnectedBefore ? 'Re-subscribed after reconnect — requesting state resync' : 'Subscribed — requesting initial resync')
          setTimeout(() => {
            if (this.abortController.signal.aborted) return
            try {
              this.callbacks.onResync?.()
            } catch (err) {
              log.warn('onResync callback threw:', err)
            }
          }, 1000)
          this.hasConnectedBefore = true

          // Track presence
          try {
            await this.channel?.track({
              online_at: Date.now(),
              user_id: this.userId
            })
          } catch (err) {
            log.warn('Failed to track presence:', err)
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          this.isSubscribed = false
          this.callbacks.onConnectionChange({ status: 'disconnected' })
          this.scheduleReconnect()
        } else if (status === 'CLOSED') {
          // Our own cleanup/reconnect never reaches here (aborted or detached
          // above), so a CLOSED on the live channel is server-side: retry.
          this.isSubscribed = false
          this.callbacks.onConnectionChange({ status: 'disconnected' })
          this.scheduleReconnect()
        }
      })

      // Safety net: hard navigation (tab close, browser back) bypasses React cleanup.
      // beforeunload ensures the channel is removed from Supabase's subscriber list.
      if (typeof window !== 'undefined') {
        const handleBeforeUnload = () => {
          if (this.channel) {
            // Synchronous untrack — best effort, no await
            this.channel.unsubscribe()
            supabase.removeChannel(this.channel)
            this.channel = null
          }
        }
        // Remove any previous listener before adding a new one (e.g. after reconnect)
        if (this.beforeUnloadHandler) {
          window.removeEventListener('beforeunload', this.beforeUnloadHandler)
        }
        window.addEventListener('beforeunload', handleBeforeUnload)
        this.beforeUnloadHandler = handleBeforeUnload
      }

      // [SUPA-03] Log active channel count for observability
      if (typeof window !== 'undefined') {
        log.info(`[SUPA-03] Active channels after subscribe: ${supabase.getChannels().length}`)
      }
    } catch (error) {
      log.error('Subscription error:', error)
      this.callbacks.onError?.(error instanceof Error ? error : new Error(String(error)))
      this.scheduleReconnect()
    }
  }

  /**
   * Handle postgres change events with deduplication
   */
  private handlePostgresEvent(
    table: DraftEvent['table'],
    payload: RealtimePostgresChangesPayload<Record<string, unknown>>
  ): void {
    if (this.abortController.signal.aborted) return

    // Create unique event ID for deduplication
    const record = (payload.new || payload.old || {}) as Record<string, unknown>
    const recordId = (record.id as string) || ''
    const updatedAt = (record.updated_at || record.created_at || Date.now()) as string | number
    const eventId = `${table}-${payload.eventType}-${recordId}-${updatedAt}`

    // Check for duplicate events within the deduplication window
    const now = Date.now()
    const lastSeen = this.lastEventIds.get(eventId)
    if (lastSeen && now - lastSeen < this.eventDedupeWindow) {
      log.info('Duplicate event ignored:', eventId)
      return
    }

    // Update last seen time
    this.lastEventIds.set(eventId, now)

    // Clean up old event IDs periodically
    if (this.lastEventIds.size > 100) {
      const cutoff = now - this.eventDedupeWindow * 2
      for (const [id, time] of this.lastEventIds) {
        if (time < cutoff) {
          this.lastEventIds.delete(id)
        }
      }
    }

    // Emit the event
    const event: DraftEvent = {
      table,
      eventType: payload.eventType as DraftEventType,
      data: payload.new as Record<string, unknown> || {},
      oldData: payload.old as Record<string, unknown>,
      timestamp: now
    }

    log.info('Event:', table, payload.eventType, recordId)
    this.callbacks.onDraftEvent(event)
  }

  /**
   * Handle presence sync
   */
  private handlePresenceSync(): void {
    if (!this.channel || this.abortController.signal.aborted) return

    const presenceState = this.channel.presenceState()
    const onlineUsers = new Set<string>()
    const userPresence = new Map<string, { online_at: number; user_id: string }>()

    for (const [key, presences] of Object.entries(presenceState)) {
      if (Array.isArray(presences) && presences.length > 0) {
        onlineUsers.add(key)
        const presence = presences[0] as { online_at?: number; user_id?: string }
        userPresence.set(key, {
          online_at: presence.online_at || Date.now(),
          user_id: presence.user_id || key
        })
      }
    }

    this.presenceState = { onlineUsers, userPresence }
    this.callbacks.onPresenceChange?.(this.presenceState)
  }

  /**
   * Handle presence join
   */
  private handlePresenceJoin(
    key: string,
    newPresences: Array<Record<string, unknown>>
  ): void {
    if (this.abortController.signal.aborted) return

    this.presenceState.onlineUsers.add(key)
    if (newPresences.length > 0) {
      const presence = newPresences[0]
      this.presenceState.userPresence.set(key, {
        online_at: (presence.online_at as number) || Date.now(),
        user_id: (presence.user_id as string) || key
      })
    }
    this.callbacks.onPresenceChange?.(this.presenceState)
  }

  /**
   * Handle presence leave
   */
  private handlePresenceLeave(
    key: string,
    _leftPresences: unknown[]
  ): void {
    if (this.abortController.signal.aborted) return

    this.presenceState.onlineUsers.delete(key)
    this.presenceState.userPresence.delete(key)
    this.callbacks.onPresenceChange?.(this.presenceState)
  }

  /**
   * Handle broadcast events
   */
  private handleBroadcast(event: string, payload: unknown): void {
    if (this.abortController.signal.aborted) return

    log.info('Broadcast:', event, payload)

    // Any participant may broadcast on this topic (realtime.messages policy),
    // so broadcast payloads are untrusted: never act on their contents.
    if (event === 'draft_deleted') {
      void this.confirmDraftDeleted()
    }

    // SUPA-04: pick/bid broadcasts only nudge a (debounced) refetch from the DB.
    // Their payload is not forwarded, so a forged broadcast cannot inject a
    // fake pick or bid; postgres_changes still delivers the real rows.
    if (event === 'pick_made' || event === 'bid_placed') {
      this.callbacks.onDraftEvent({
        table: event === 'pick_made' ? 'picks' : 'auctions',
        eventType: '*',
        data: {},
        timestamp: Date.now()
      })
    }
  }

  /**
   * A draft_deleted broadcast is sent BEFORE the server soft-deletes the row
   * (draft-lifecycle-service deleteDraft), so re-read the row a few seconds
   * later and only eject the user once the DB agrees.
   */
  private async confirmDraftDeleted(delays: number[] = [3000, 5000]): Promise<void> {
    for (const delay of delays) {
      await new Promise(resolve => setTimeout(resolve, delay))
      if (this.abortController.signal.aborted) return
      const { data, error } = await supabase
        .from('drafts')
        .select('deleted_at')
        .eq('id', this.draftId)
        .maybeSingle()
      if (this.abortController.signal.aborted) return
      // Row gone (or hidden by RLS) or soft-deleted: the deletion is real.
      if (!error && (!data || data.deleted_at)) {
        this.callbacks.onDraftEvent({
          table: 'drafts',
          eventType: 'DELETE',
          data: { id: this.draftId, deleted: true },
          timestamp: Date.now()
        })
        return
      }
    }
    log.warn('Ignoring draft_deleted broadcast: draft still exists')
  }

  /**
   * After max reconnect attempts the manager stops retrying. Coming back
   * online or to the tab is a cheap signal to try again from scratch.
   */
  private addWakeListeners(): void {
    if (this.wakeHandler || typeof window === 'undefined') return
    this.wakeHandler = () => {
      if (!this.failed || this.abortController.signal.aborted) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      this.failed = false
      this.reconnectAttempts = 0
      void this.reconnect()
    }
    window.addEventListener('online', this.wakeHandler)
    document.addEventListener('visibilitychange', this.wakeHandler)
  }

  private removeWakeListeners(): void {
    if (!this.wakeHandler || typeof window === 'undefined') return
    window.removeEventListener('online', this.wakeHandler)
    document.removeEventListener('visibilitychange', this.wakeHandler)
    this.wakeHandler = null
  }

  /**
   * Schedule reconnection with exponential backoff
   */
  private scheduleReconnect(): void {
    if (this.abortController.signal.aborted) {
      log.info('Reconnection cancelled - aborted')
      return
    }

    // CHANNEL_ERROR and CLOSED can both fire for one failure; retry once.
    if (this.reconnectTimer) return

    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      log.error('Max reconnection attempts reached')
      this.failed = true
      this.callbacks.onConnectionChange({
        status: 'failed',
        error: 'Max reconnection attempts reached'
      })
      return
    }

    const baseDelay = Math.min(
      this.baseReconnectDelay * Math.pow(2, this.reconnectAttempts),
      this.maxReconnectDelay
    )
    // Add ±20% random jitter to prevent thundering herd
    const jitter = baseDelay * 0.4 * (Math.random() - 0.5)
    const delay = Math.round(baseDelay + jitter)
    this.reconnectAttempts++

    log.info(`Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`)
    this.callbacks.onConnectionChange({
      status: 'reconnecting',
      attempt: this.reconnectAttempts
    })

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (!this.abortController.signal.aborted) {
        this.reconnect()
      }
    }, delay)
  }

  /**
   * Perform reconnection
   */
  private async reconnect(): Promise<void> {
    log.info('Reconnecting...')

    // Clean up existing channel. Detach first so its CLOSED callback is
    // ignored instead of flipping the badge to Offline mid-reconnect.
    const old = this.channel
    this.channel = null
    this.isSubscribed = false
    if (old) {
      try {
        await old.unsubscribe()
        supabase.removeChannel(old)
      } catch (err) {
        log.warn('Error during reconnect cleanup:', err)
      }
    }

    // Subscribe again
    await this.subscribe()
  }

  /**
   * Get current presence state
   */
  getPresenceState(): PresenceState {
    return this.presenceState
  }

  /**
   * Check if currently connected
   */
  isConnected(): boolean {
    return this.isSubscribed
  }

  /**
   * Clean up all subscriptions
   */
  async cleanup(): Promise<void> {
    log.info('Cleaning up...')

    // Remove beforeunload safety net listener to prevent memory leaks
    if (this.beforeUnloadHandler && typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', this.beforeUnloadHandler)
      this.beforeUnloadHandler = null
    }
    this.removeWakeListeners()

    // Signal abort to stop all pending operations
    this.abortController.abort()
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }

    // Clean up channel
    if (this.channel) {
      try {
        await this.channel.unsubscribe()
        supabase.removeChannel(this.channel)
      } catch (err) {
        log.warn('Error during cleanup:', err)
      }
      this.channel = null
    }

    this.isSubscribed = false
    this.lastEventIds.clear()
    this.presenceState = {
      onlineUsers: new Set(),
      userPresence: new Map()
    }
  }
}

// ============================================
// Factory Function
// ============================================

/**
 * Create a new DraftRealtimeManager instance
 */
export function createDraftRealtimeManager(
  draftId: string,
  userId: string,
  callbacks: DraftRealtimeCallbacks
): DraftRealtimeManager {
  return new DraftRealtimeManager(draftId, userId, callbacks)
}

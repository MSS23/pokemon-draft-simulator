'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase, prepareRealtimeAuth } from '@/lib/supabase'
import {
  deleteChatMessage,
  fetchChatMessages,
  getLastReadAt,
  getMutedSenders,
  sendChatMessage,
  setLastReadAt,
  setMutedSenders,
  validateChatMessage,
  type ChatMessage,
} from '@/lib/draft-chat'
import { notificationService } from '@/lib/notification-service'
import { createLogger } from '@/lib/logger'

const log = createLogger('DraftChat')
const MAX_RETRIES = 6
const ts = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0)

export interface UseDraftChatOptions {
  draftId: string | null | undefined
  userId: string | null | undefined
  senderName: string
  /** false for spectators, guests and when the feature flag is off: no fetch, no subscribe. */
  enabled: boolean
  /** Panel visible to the user (inline panel, or open drawer / sheet). */
  isOpen: boolean
}

export interface DraftChatState {
  messages: ChatMessage[]
  unreadCount: number
  mutedSenders: string[]
  isLoading: boolean
  isSending: boolean
  error: string | null
  send: (text: string) => Promise<boolean>
  remove: (id: string) => Promise<void>
  toggleMute: (senderId: string) => void
  markRead: () => void
  clearError: () => void
}

export function useDraftChat({ draftId, userId, senderName, enabled, isOpen }: UseDraftChatOptions): DraftChatState {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [lastReadAt, setLastRead] = useState<string | null>(null)
  const [mutedSenders, setMuted] = useState<string[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [isSending, setIsSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const active = enabled && !!draftId && !!userId

  // Live values for the realtime callback without resubscribing.
  const isOpenRef = useRef(isOpen)
  isOpenRef.current = isOpen
  const mutedRef = useRef(mutedSenders)
  mutedRef.current = mutedSenders

  useEffect(() => {
    if (!active || !draftId) return
    setLastRead(getLastReadAt(draftId))
    setMuted(getMutedSenders(draftId))
  }, [active, draftId])

  useEffect(() => {
    if (!active || !draftId || !userId) {
      setMessages([])
      return
    }
    let cancelled = false
    let channel: RealtimeChannel | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let attempts = 0

    const load = async () => {
      try {
        const rows = await fetchChatMessages(draftId)
        if (cancelled) return
        // Keep rows that arrived live during the fetch.
        setMessages(prev => {
          const ids = new Set(rows.map(r => r.id))
          return [...rows, ...prev.filter(m => !ids.has(m.id))]
        })
      } catch (err) {
        log.warn('Chat fetch failed:', err)
        if (!cancelled) setError('Could not load chat.')
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    const onInsert = (row: ChatMessage) => {
      if (row.draft_id !== draftId) return
      setMessages(prev => (prev.some(m => m.id === row.id) ? prev : [...prev, row]))
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
      if ((!isOpenRef.current || hidden) && !mutedRef.current.includes(row.sender_id)) {
        notificationService.notifyNewChatMessage(row.sender_name, row.message, row.sender_id === userId)
      }
    }

    const scheduleRetry = () => {
      if (cancelled || retryTimer || attempts >= MAX_RETRIES) return
      const delay = Math.min(1000 * 2 ** attempts, 30000)
      attempts++
      retryTimer = setTimeout(() => {
        retryTimer = null
        void subscribe()
      }, delay)
    }

    const subscribe = async () => {
      if (channel) {
        const old = channel
        channel = null
        try { await old.unsubscribe(); supabase.removeChannel(old) } catch { /* already gone */ }
      }
      // Private topic: join with a fresh Clerk token, never as anon (054 policy).
      const { token, signedIn } = await prepareRealtimeAuth()
      if (cancelled) return
      if (signedIn && !token) {
        scheduleRetry()
        return
      }
      const ch = supabase.channel(`chat:${draftId}`, { config: { private: true } })
      channel = ch
      ch
        .on('postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `draft_id=eq.${draftId}` },
          (payload) => onInsert(payload.new as ChatMessage))
        // DELETE events cannot be filtered and carry only the primary key under RLS.
        .on('postgres_changes',
          { event: 'DELETE', schema: 'public', table: 'chat_messages' },
          (payload) => {
            const id = (payload.old as { id?: string } | null)?.id
            if (id) setMessages(prev => prev.filter(m => m.id !== id))
          })
        .subscribe((status) => {
          if (cancelled || channel !== ch) return
          if (status === 'SUBSCRIBED') {
            attempts = 0
            void load() // catch up on anything sent while joining or offline
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            scheduleRetry()
          }
        })
    }

    setIsLoading(true)
    void load()
    void subscribe()

    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
      if (channel) {
        const ch = channel
        channel = null
        void ch.unsubscribe()
        supabase.removeChannel(ch)
      }
    }
  }, [active, draftId, userId])

  const markRead = useCallback(() => {
    if (!draftId) return
    const latest = messages[messages.length - 1]?.created_at ?? new Date().toISOString()
    setLastRead(prev => (ts(prev) >= ts(latest) ? prev : latest))
    if (ts(lastReadAt) < ts(latest)) setLastReadAt(draftId, latest)
  }, [draftId, messages, lastReadAt])

  // Visible panel: everything on screen counts as read.
  useEffect(() => {
    if (!active || !isOpen) return
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    markRead()
  }, [active, isOpen, messages, markRead])

  useEffect(() => {
    if (!active || !isOpen || typeof document === 'undefined') return
    const onVisible = () => { if (document.visibilityState === 'visible') markRead() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [active, isOpen, markRead])

  const unreadCount = useMemo(() => messages.filter(m =>
    m.sender_id !== userId &&
    !mutedSenders.includes(m.sender_id) &&
    ts(m.created_at) > ts(lastReadAt)
  ).length, [messages, userId, mutedSenders, lastReadAt])

  const send = useCallback(async (text: string): Promise<boolean> => {
    if (!active || !draftId || !userId) return false
    const invalid = validateChatMessage(text)
    if (invalid) {
      setError(invalid)
      return false
    }
    setIsSending(true)
    setError(null)
    try {
      const row = await sendChatMessage({ draftId, senderId: userId, senderName, message: text })
      setMessages(prev => (prev.some(m => m.id === row.id) ? prev : [...prev, row]))
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Message not sent. Try again.')
      return false
    } finally {
      setIsSending(false)
    }
  }, [active, draftId, userId, senderName])

  const remove = useCallback(async (id: string) => {
    try {
      await deleteChatMessage(id)
      setMessages(prev => prev.filter(m => m.id !== id))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete message.')
    }
  }, [])

  const toggleMute = useCallback((senderId: string) => {
    if (!draftId) return
    setMuted(prev => {
      const next = prev.includes(senderId) ? prev.filter(s => s !== senderId) : [...prev, senderId]
      setMutedSenders(draftId, next)
      return next
    })
  }, [draftId])

  const clearError = useCallback(() => setError(null), [])

  return { messages, unreadCount, mutedSenders, isLoading, isSending, error, send, remove, toggleMute, markRead, clearError }
}

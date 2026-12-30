'use client'

import { memo, useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { MessageSquare, Send, Trash2, VolumeX, X, Lock, LogIn } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { CHAT_MAX_LENGTH, type ChatAccess, type ChatMessage } from '@/lib/draft-chat'
import type { DraftChatState } from '@/hooks/useDraftChat'

/** Header button that opens the drawer / sheet. data-chat-toggle is clicked by notification-service. */
export const DraftChatToggle = memo(function DraftChatToggle({
  unreadCount,
  isOpen,
  onToggle,
}: { unreadCount: number; isOpen: boolean; onToggle: () => void }) {
  return (
    <Button
      variant={isOpen ? 'default' : 'outline'}
      size="sm"
      onClick={onToggle}
      className="h-8 px-2 sm:px-3 relative"
      data-chat-toggle
      aria-label={unreadCount > 0 ? `Draft chat, ${unreadCount} unread` : 'Draft chat'}
      aria-expanded={isOpen}
      title="Draft chat"
    >
      <MessageSquare className="h-4 w-4 sm:mr-1.5" />
      <span className="hidden sm:inline">Chat</span>
      {unreadCount > 0 && !isOpen && (
        <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-red-500 text-[10px] font-bold text-white flex items-center justify-center">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </Button>
  )
})

interface DraftChatPanelProps {
  chat: DraftChatState
  access: ChatAccess
  userId: string | null | undefined
  isHost: boolean
  /** false once the draft is completed: history stays, composer is replaced. */
  writable: boolean
  /** Current names by Clerk id; falls back to the stored sender_name snapshot. */
  nameById?: Record<string, string>
  onSignIn?: () => void
  className?: string
}

const timeLabel = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

// The drawer unmounts the panel when it closes; keep the unsent message.
// Keyed by page path so text typed in one room never appears in another.
const unsentDrafts = new Map<string, string>()
const draftKey = () => (typeof window === 'undefined' ? '' : window.location.pathname)

/** Messages + composer. Renders nothing for spectators ('hidden'). */
export function DraftChatPanel({ chat, access, userId, isHost, writable, nameById, onSignIn, className }: DraftChatPanelProps) {
  const [text, setTextState] = useState(() => unsentDrafts.get(draftKey()) ?? '')
  const setText = useCallback((value: string) => { unsentDrafts.set(draftKey(), value); setTextState(value) }, [])
  const listRef = useRef<HTMLDivElement>(null)
  const { messages, mutedSenders, send, remove, toggleMute, isSending, error, clearError } = chat

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length])

  const submit = useCallback(async (e?: FormEvent) => {
    e?.preventDefault()
    if (isSending) return
    if (await send(text)) setText('')
  }, [isSending, send, text, setText])

  const onKeyDown = useCallback((e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void submit()
    }
  }, [submit])

  if (access === 'hidden') return null

  if (access === 'guest') {
    return (
      <div className={cn('flex items-center gap-2 rounded-lg border p-3 text-sm text-muted-foreground', className)}>
        <LogIn className="h-4 w-4 shrink-0" />
        <span className="flex-1">Sign in to chat.</span>
        {onSignIn && <Button size="sm" variant="outline" className="h-8" onClick={onSignIn}>Sign in</Button>}
      </div>
    )
  }

  const visible = messages.filter(m => !mutedSenders.includes(m.sender_id))
  const hiddenCount = messages.length - visible.length
  const remaining = CHAT_MAX_LENGTH - text.trim().length

  return (
    <div className={cn('flex flex-col min-h-0', className)} data-testid="draft-chat-panel">
      <div
        ref={listRef}
        className="flex-1 min-h-0 overflow-y-auto space-y-2 p-3"
        role="log"
        aria-live="polite"
        aria-label="Draft chat messages"
      >
        {chat.isLoading && messages.length === 0 && (
          <p className="text-xs text-muted-foreground text-center py-4">Loading chat…</p>
        )}
        {!chat.isLoading && visible.length === 0 && (
          <p className="text-xs text-muted-foreground text-center py-4">
            {writable ? 'No messages yet. Say hi to the other players.' : 'No messages in this draft.'}
          </p>
        )}
        {visible.map(m => (
          <ChatRow
            key={m.id}
            message={m}
            name={nameById?.[m.sender_id] || m.sender_name}
            isOwn={m.sender_id === userId}
            canDelete={writable && (m.sender_id === userId || isHost)}
            onDelete={remove}
            onMute={toggleMute}
          />
        ))}
        {hiddenCount > 0 && (
          <p className="text-[11px] text-muted-foreground text-center">
            {hiddenCount} message{hiddenCount === 1 ? '' : 's'} from muted players hidden.{' '}
            <button type="button" className="underline" onClick={() => mutedSenders.forEach(toggleMute)}>Unmute all</button>
          </p>
        )}
      </div>

      {writable ? (
        <form onSubmit={submit} className="sticky bottom-0 border-t bg-background p-2">
          {error && (
            <div role="alert" className="mb-1 flex items-center justify-between text-xs text-destructive">
              <span>{error}</span>
              <button type="button" onClick={clearError} aria-label="Dismiss error"><X className="h-3 w-3" /></button>
            </div>
          )}
          <div className="flex items-end gap-2">
            <textarea
              value={text}
              onChange={e => { setText(e.target.value); if (error) clearError() }}
              onKeyDown={onKeyDown}
              maxLength={CHAT_MAX_LENGTH + 20}
              rows={1}
              placeholder="Message the room"
              aria-label="Chat message"
              className="flex-1 min-h-[40px] max-h-24 resize-none rounded-md border bg-background px-3 py-2 text-base md:text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <Button type="submit" size="icon" className="h-10 w-10 shrink-0" disabled={isSending || !text.trim() || remaining < 0} aria-label="Send message">
              <Send className="h-4 w-4" />
            </Button>
          </div>
          <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
            <span>Host can remove messages.</span>
            <span className={cn(remaining < 0 && 'text-destructive font-medium')} aria-label="Characters left">{remaining}</span>
          </div>
        </form>
      ) : (
        <div className="border-t p-2 text-xs text-muted-foreground flex items-center gap-1.5">
          <Lock className="h-3 w-3" /> The draft has ended. Chat is read-only.
        </div>
      )}
    </div>
  )
}

const ChatRow = memo(function ChatRow({ message, name, isOwn, canDelete, onDelete, onMute }: {
  message: ChatMessage
  name: string
  isOwn: boolean
  canDelete: boolean
  onDelete: (id: string) => void
  onMute: (senderId: string) => void
}) {
  return (
    <div className={cn('group flex flex-col text-sm', isOwn && 'items-end')}>
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <span className="font-semibold text-foreground">{isOwn ? 'You' : name}</span>
        <span>{timeLabel(message.created_at)}</span>
        {!isOwn && (
          <button type="button" onClick={() => onMute(message.sender_id)} aria-label={`Mute ${name}`} title="Mute (only for you)"
            className="opacity-60 hover:opacity-100">
            <VolumeX className="h-3 w-3" />
          </button>
        )}
        {canDelete && (
          <button type="button" onClick={() => onDelete(message.id)} aria-label={`Delete message from ${isOwn ? 'you' : name}`}
            className="opacity-60 hover:opacity-100 hover:text-destructive">
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </div>
      <p className={cn('mt-0.5 max-w-[85%] whitespace-pre-wrap break-words rounded-lg px-3 py-1.5',
        isOwn ? 'bg-primary text-primary-foreground' : 'bg-muted')}>
        {message.message}
      </p>
    </div>
  )
})

/**
 * During the draft: a bottom sheet on mobile (modelled on MobileWishlistSheet)
 * and a bottom-right drawer on desktop, so the on-the-clock hero stays visible.
 */
export function DraftChatDock({ isOpen, onClose, children }: { isOpen: boolean; onClose: () => void; children: React.ReactNode }) {
  return (
    <aside
      aria-label="Draft chat"
      aria-hidden={!isOpen}
      data-testid="draft-chat-dock"
      className={cn(
        'fixed z-50 flex flex-col bg-background shadow-2xl transition-transform duration-300 ease-out',
        'inset-x-0 bottom-0 h-[min(60vh,calc(100dvh-var(--pinned-top,0px)))] rounded-t-xl border-t pb-[env(safe-area-inset-bottom)] md:pb-0',
        'md:inset-x-auto md:right-4 md:bottom-4 md:h-[min(65vh,520px)] md:w-96 md:rounded-xl md:border',
        isOpen ? 'translate-y-0' : 'translate-y-[110%] pointer-events-none',
      )}
    >
      <div className="flex justify-center pt-2 md:hidden">
        <div className="w-12 h-1 bg-gray-300 dark:bg-gray-600 rounded-full" />
      </div>
      <div className="flex items-center justify-between border-b px-3 py-2">
        <h3 className="font-semibold text-sm flex items-center gap-2">
          <MessageSquare className="h-4 w-4" /> Draft chat
        </h3>
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onClose} aria-label="Close chat">
          <X className="h-4 w-4" />
        </Button>
      </div>
      {isOpen && children}
    </aside>
  )
}

/** Lobby and completed rooms: full-width panel below the lobby card / results. */
export function DraftChatSection({ children }: { children: React.ReactNode }) {
  return (
    <section id="draft-chat" aria-label="Draft chat" className="mb-4 flex h-[420px] flex-col rounded-lg border bg-card">
      <h2 className="flex items-center gap-2 border-b px-3 py-2 text-sm font-semibold">
        <MessageSquare className="h-4 w-4" /> Draft chat
      </h2>
      {children}
    </section>
  )
}

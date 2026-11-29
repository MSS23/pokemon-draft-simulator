/**
 * Draft chat (Batch 1 / MVP): one room per draft, stored in public.chat_messages.
 *
 * Access is enforced by migration 054 (RLS + trigger): only players
 * (participants.team_id set) and the host can read or write, the room is
 * read-only once the draft is completed, 280 characters max, 1 message / 2 s
 * and 30 / 5 min per sender. This module only mirrors those rules for the UI.
 */
import { supabase } from '@/lib/supabase'

export const CHAT_MAX_LENGTH = 280
export const CHAT_HISTORY_LIMIT = 200
export const CHAT_RATE_LIMIT_MESSAGE = "You're sending too fast."

export interface ChatMessage {
  id: string
  draft_id: string
  sender_id: string
  sender_name: string
  message: string
  created_at: string
}

const COLUMNS = 'id, draft_id, sender_id, sender_name, message, created_at'

/** Who may see the chat, mirroring public.is_draft_chat_member(). */
export type ChatAccess = 'member' | 'guest' | 'hidden'

export function getChatAccess(params: {
  signedInUserId: string | null | undefined
  hostId: string | null | undefined
  participants: ReadonlyArray<{ userId: string | null; team_id: string | null }> | undefined
}): ChatAccess {
  const { signedInUserId, hostId, participants } = params
  if (!signedInUserId) return 'guest'
  if (hostId && hostId === signedInUserId) return 'member'
  const me = participants?.find(p => p.userId === signedInUserId)
  return me?.team_id ? 'member' : 'hidden'
}

/** UI status values the composer may send in (DB: setup / active / paused). */
export function isChatWritable(status: string | undefined): boolean {
  return status === 'waiting' || status === 'drafting' || status === 'paused'
}

/** Returns an error message for the composer, or null if the text can be sent. */
export function validateChatMessage(text: string): string | null {
  const trimmed = text.trim()
  if (!trimmed) return 'Type a message first.'
  if (trimmed.length > CHAT_MAX_LENGTH) return `Messages are limited to ${CHAT_MAX_LENGTH} characters.`
  return null
}

/** Friendly text for an insert error (PT429 is the rate-limit trigger, HTTP 429). */
export function chatErrorMessage(error: { code?: string; message?: string; hint?: string } | null | undefined): string {
  if (!error) return 'Message not sent. Try again.'
  if (error.code === 'PT429' || error.hint === 'chat_rate_limited' || /too fast/i.test(error.message ?? '')) {
    return CHAT_RATE_LIMIT_MESSAGE
  }
  if (error.code === '23514') return `Messages are limited to ${CHAT_MAX_LENGTH} characters.`
  if (error.code === '42501') return 'This chat is read-only.'
  return 'Message not sent. Try again.'
}

export async function fetchChatMessages(draftId: string): Promise<ChatMessage[]> {
  const { data, error } = await supabase
    .from('chat_messages')
    .select(COLUMNS)
    .eq('draft_id', draftId)
    .order('created_at', { ascending: false })
    .limit(CHAT_HISTORY_LIMIT)
  if (error) throw new Error(`Failed to load chat: ${error.message}`)
  return ((data ?? []) as ChatMessage[]).reverse()
}

export async function sendChatMessage(params: {
  draftId: string
  senderId: string
  senderName: string
  message: string
}): Promise<ChatMessage> {
  const invalid = validateChatMessage(params.message)
  if (invalid) throw new Error(invalid)
  const { data, error } = await supabase
    .from('chat_messages')
    .insert({
      draft_id: params.draftId,
      sender_id: params.senderId,
      // The trigger overwrites this with participants.display_name when present.
      sender_name: params.senderName,
      message: params.message.trim(),
      message_type: 'text',
    })
    .select(COLUMNS)
    .single()
  if (error) throw new Error(chatErrorMessage(error))
  return data as ChatMessage
}

export async function deleteChatMessage(id: string): Promise<void> {
  const { data, error } = await supabase.from('chat_messages').delete().eq('id', id).select('id')
  if (error) throw new Error(`Failed to delete message: ${error.message}`)
  // RLS hides a denied delete as 0 rows (e.g. the room became read-only).
  if (!data?.length) throw new Error('Could not delete message.')
}

// ---------------------------------------------------------------------------
// Per-viewer conveniences in localStorage (never the source of truth).
// ---------------------------------------------------------------------------
const lastReadKey = (draftId: string) => `draft-chat:last-read:${draftId}`
const mutedKey = (draftId: string) => `draft-chat:muted:${draftId}`

function readStorage(key: string): string | null {
  try { return window.localStorage.getItem(key) } catch { return null }
}
function writeStorage(key: string, value: string): void {
  try { window.localStorage.setItem(key, value) } catch { /* private mode */ }
}

export function getLastReadAt(draftId: string): string | null {
  return readStorage(lastReadKey(draftId))
}
export function setLastReadAt(draftId: string, iso: string): void {
  writeStorage(lastReadKey(draftId), iso)
}

export function getMutedSenders(draftId: string): string[] {
  try {
    const parsed = JSON.parse(readStorage(mutedKey(draftId)) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string') : []
  } catch {
    return []
  }
}
export function setMutedSenders(draftId: string, ids: string[]): void {
  writeStorage(mutedKey(draftId), JSON.stringify(ids))
}

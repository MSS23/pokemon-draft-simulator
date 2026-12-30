/**
 * Draft History Service — History, results, and public draft methods extracted from DraftService
 *
 * Standalone functions for fetching draft history, results, and public draft listings.
 */
import { supabase } from './supabase'
import { createLogger } from '@/lib/logger'
import { ACTIVE_FETCH_LIMIT, TURN_COLUMNS, activeSince, isListedActive, isTestRoom, listedName } from '@/lib/public-listing'
import type { DraftState } from './draft-service'

const log = createLogger('DraftHistoryService')

// Lazy import to avoid circular deps
async function getDraftStateLazy(draftId: string): Promise<DraftState | null> {
  const { DraftService } = await import('./draft-service')
  return DraftService.getDraftState(draftId)
}

/**
 * Get draft history/results for browsing past drafts
 */
export async function getDraftHistory(limit: number = 20, offset: number = 0): Promise<Record<string, unknown>[]> {
  if (!supabase) throw new Error('Supabase not available')

  // draft_history is a view/table not in Database type
  const { data, error } = await (supabase.from as unknown as (table: string) => ReturnType<typeof supabase.from>)('draft_history')
    .select('*')
    .order('completed_at', { ascending: false })
    .range(offset, offset + limit - 1)

  if (error) {
    log.error('Error fetching draft history:', error)
    throw new Error('Failed to fetch draft history')
  }

  return data || []
}

/**
 * Get detailed results for a specific completed draft
 */
export async function getDraftResults(draftId: string): Promise<Record<string, unknown> | null> {
  if (!supabase) throw new Error('Supabase not available')

  const draftState = await getDraftStateLazy(draftId)
  if (!draftState) return null

  // draft_results is a table not in Database type
  const { data: result, error } = await (supabase.from as unknown as (table: string) => ReturnType<typeof supabase.from>)('draft_results')
    .select(`
      *,
      teams:draft_result_teams(*)
    `)
    .eq('draft_id', draftState.draft.id)
    .single()

  if (error) {
    log.error('Error fetching draft results:', error)
    return null
  }

  return result
}

/**
 * Manually save draft results (if auto-save trigger didn't work)
 */
export async function saveDraftResults(draftId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not available')

  const draftState = await getDraftStateLazy(draftId)
  if (!draftState) {
    throw new Error('Draft not found')
  }

  const internalId = draftState.draft.id

  // Get the draft
  const { data: draft, error: draftError } = await supabase
    .from('drafts')
    .select('*')
    .eq('id', internalId)
    .single()

  if (draftError || !draft) {
    throw new Error('Draft not found')
  }

  // Manually trigger the save by updating the draft status
  // This will trigger the save_draft_results_trigger
  const { error: updateError } = await supabase
    .from('drafts')
    .update({
      updated_at: new Date().toISOString()
    })
    .eq('id', internalId)

  if (updateError) {
    throw new Error(`Failed to trigger save: ${updateError.message}`)
  }
}

/**
 * Delete draft results (for cleanup)
 */
export async function deleteDraftResults(draftResultId: string): Promise<void> {
  if (!supabase) throw new Error('Supabase not available')

  // draft_results is a table not in Database type
  const { error } = await (supabase.from as unknown as (table: string) => ReturnType<typeof supabase.from>)('draft_results')
    .delete()
    .eq('id', draftResultId)

  if (error) {
    log.error('Error deleting draft results:', error)
    throw new Error('Failed to delete draft results')
  }
}

/** For an active list, before its limit: drops idle rooms and test rooms, and puts the host's username, or a shortened name, in default draft titles. */
export async function forPublicList<T extends { name: string; description?: string | null; host_id: string | null } & Parameters<typeof isListedActive>[0]>(rows: T[], limit: number, offset = 0): Promise<T[]> {
  const rooms = rows.filter((row) => isListedActive(row) && !isTestRoom(row)).slice(offset, offset + limit)
  const hostIds = [...new Set(rooms.map((row) => row.host_id).filter((id): id is string => !!id))]
  if (!supabase || hostIds.length === 0) return rooms
  const { data, error } = await supabase.from('user_profiles').select('user_id, username').in('user_id', hostIds)
  if (error) log.warn('Could not load host usernames', { error: error.message })
  const usernames = new Map((data ?? []).map((p) => [p.user_id, p.username]))
  return rooms.map((row) => ({ ...row, name: listedName(row.name, usernames.get(row.host_id ?? '')) }))
}

/**
 * Get public drafts. Unless completed drafts are asked for, only rooms with
 * activity in the last 24 hours or a turn still running, without our own test rooms.
 */
export async function getPublicDrafts(options?: {
  status?: 'setup' | 'active' | 'completed' | 'paused'
  limit?: number
  offset?: number
  lobby?: boolean
}): Promise<Array<{
  roomCode: string
  name: string
  status: string
  maxTeams: number
  currentTeams: number
  format: string
  formatId?: string
  hasPassword: boolean
  createdAt: string
  updatedAt: string
  description: string | null
  tags: string[] | null
  spectatorCount: number
}>> {
  if (!supabase) throw new Error('Supabase not available')

  const { status, limit = 20, offset = 0 } = options || {}

  let query = supabase
    .from('drafts')
    .select(`
      room_code, name, status, host_id, max_teams, format, format_id:settings->>formatId,
      created_at, updated_at, description, tags, spectator_count, has_password, teams(count), ${TURN_COLUMNS}
    `)
    .eq('is_public', true)
    .is('deleted_at', null)
    .order(options?.lobby ? 'updated_at' : 'created_at', { ascending: false })

  if (status === 'completed') query = query.range(offset, offset + limit - 1)
  else query = query.gte('updated_at', activeSince()).range(0, ACTIVE_FETCH_LIMIT - 1)
  if (status) query = query.eq('status', status)
  else query = query.in('status', options?.lobby ? ['setup', 'active'] : ['setup', 'active', 'paused'])

  const { data, error } = await query

  if (error) {
    log.error('Error fetching public drafts:', error)
    throw new Error('Failed to fetch public drafts')
  }

  const listed = status === 'completed' ? data ?? [] : await forPublicList(data ?? [], limit, offset)
  return listed.map((draft) => ({
    roomCode: draft.room_code || '',
    name: draft.name,
    status: draft.status,
    maxTeams: draft.max_teams,
    currentTeams: (draft.teams as unknown as { count: number }[])?.[0]?.count || 0,
    format: draft.format,
    formatId: draft.format_id ?? undefined,
    hasPassword: !!draft.has_password,
    createdAt: draft.created_at,
    updatedAt: draft.updated_at,
    description: draft.description,
    tags: draft.tags,
    spectatorCount: draft.spectator_count || 0
  }))
}

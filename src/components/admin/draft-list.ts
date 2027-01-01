import { supabase } from '@/lib/supabase'

export interface AdminDraft {
  id: string
  room_code: string | null
  name: string
  status: string
  created_at: string | null
  is_public: boolean
  max_teams: number
  format: string
}

/** Well under the 1,000 rows one PostgREST answer may hold. */
export const DRAFT_PAGE_SIZE = 50

/** A value for a PostgREST `or` filter: LIKE wildcards are literal, quotes cannot end the value. */
const containing = (text: string) =>
  `"%${text.replace(/[\\%_]/g, '\\$&').replace(/[\\"]/g, '\\$&')}%"`

/**
 * One page of drafts, newest first. `after` is the last row already shown: paging from that row, not
 * from an offset, never skips or repeats a draft when others are made or deleted in between.
 * `matching` and `total` are counted with the first page only.
 */
export async function loadDraftPage(search: string, after?: AdminDraft): Promise<{ drafts: AdminDraft[]; matching: number | null; total: number | null }> {
  if (!supabase) throw new Error('Supabase not available')
  let query = supabase
    .from('drafts')
    .select('id, room_code, name, status, created_at, is_public, max_teams, format', after ? undefined : { count: 'exact' })
  if (search) query = query.or(`room_code.ilike.${containing(search)},name.ilike.${containing(search)}`)
  if (after) {
    query = after.created_at
      ? query.or(`created_at.lt."${after.created_at}",and(created_at.eq."${after.created_at}",id.lt.${after.id}),created_at.is.null`)
      : query.is('created_at', null).lt('id', after.id)
  }
  const [page, all] = await Promise.all([
    query.order('created_at', { ascending: false, nullsFirst: false }).order('id', { ascending: false }).limit(DRAFT_PAGE_SIZE),
    search && !after ? supabase.from('drafts').select('id', { count: 'exact', head: true }) : null,
  ])
  if (page.error) throw page.error
  if (all?.error) throw all.error
  return { drafts: (page.data ?? []) as unknown as AdminDraft[], matching: page.count, total: all ? all.count : page.count }
}

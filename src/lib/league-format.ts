import { getFormatById } from '@/lib/formats'
import { supabase } from '@/lib/supabase'
import type { League } from '@/types'

/**
 * The league's format for pages anyone can open. It never reads `drafts.settings`, which also holds the team
 * sheets, so it is null for a league whose format is saved only there.
 */
export async function loadPublicFormatId(league: League): Promise<string | null> {
  let id = (league.settings as { formatId?: string } | undefined)?.formatId
  if (!id && supabase && league.draftId) {
    const { data } = await supabase.from('drafts').select('ruleset').eq('id', league.draftId).maybeSingle()
    id = data?.ruleset ?? undefined
  }
  // The column's default ("regulation-h") is not a format.
  return id && getFormatById(id) ? id : null
}

/** The format of the league's draft, for Matchup Prep. Null when the viewer may not read it. An error throws, so nobody preps under the wrong rules. */
export async function loadFormatId(league: League): Promise<string | null> {
  const own = (league.settings as { formatId?: string } | undefined)?.formatId ?? null
  if (!supabase || !league.draftId) return own
  const { data, error } = await supabase.from('drafts').select('settings, ruleset').eq('id', league.draftId).maybeSingle()
  if (error) throw error
  return (data?.settings as { formatId?: string } | null)?.formatId || data?.ruleset || own
}

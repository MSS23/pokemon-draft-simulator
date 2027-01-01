import type { Metadata } from 'next'
import { unstable_cache } from 'next/cache'
import { createClient } from '@supabase/supabase-js'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Whether the league's draft is public: the rule of the sitemap. Until migration 068 anon reads private leagues too, so ask for it. */
const isPublicLeague = unstable_cache(async (id: string): Promise<boolean> => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return false
  const supabase = createClient(url, key, {
    auth: { persistSession: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(2000) }) },
  })
  const { data, error } = await supabase
    .from('leagues').select('id, drafts!inner(is_public)').eq('id', id).eq('drafts.is_public', true).maybeSingle()
  if (error) throw new Error(error.message) // not cached
  return !!data
}, ['public-league'], { revalidate: 300 })

/**
 * Only a public league may be indexed. A private league, one that does not exist and a failed lookup get the same
 * answer, so the page never tells that a private league exists.
 */
export async function leagueRobots(id: string): Promise<Metadata['robots']> {
  const listed = UUID_RE.test(id) && await isPublicLeague(id.toLowerCase()).catch(() => false)
  return { index: listed, follow: listed }
}

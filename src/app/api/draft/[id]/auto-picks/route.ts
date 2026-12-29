import { auth } from '@clerk/nextjs/server'
import { autoPickKeyPrefix, readAutoPick } from '@/lib/auto-pick-reason'
import { createLogger } from '@/lib/logger'
import { createServiceRoleClient } from '@/lib/supabase-server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const log = createLogger('api/draft/auto-picks')
const reply = (body: object, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

/**
 * The picks the server made for the signed-in caller in this draft, and why. Only their own rows are
 * ever read. A guest cookie is not proof of who is asking, so guests get 401.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  // Also keeps LIKE wildcards out of the prefix below.
  if (!/^[a-zA-Z0-9-]{1,64}$/.test(id)) return reply({ error: 'Invalid draft id' }, 400)
  try {
    const { userId } = await auth()
    if (!userId) return reply({ error: 'Unauthorized' }, 401)
    const { data, error } = await createServiceRoleClient()
      .from('private_game_notes')
      .select('notebook_key, book')
      .eq('user_id', userId)
      .like('notebook_key', `${autoPickKeyPrefix(id)}%`)
    if (error) throw new Error(error.message)
    return reply({ picks: (data ?? []).flatMap(row => readAutoPick(id, row) ?? []) })
  } catch (err) {
    log.error('Auto-picks not loaded', { id, error: err instanceof Error ? err.message : String(err) })
    return reply({ error: 'Auto-picks unavailable' }, 503)
  }
}

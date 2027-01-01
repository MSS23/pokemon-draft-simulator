import { NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { z } from 'zod'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createServiceRoleClient } from '@/lib/supabase-server'
import { guarded } from '@/lib/api-guard'
import { MAX_DEVICES } from '@/lib/draft-push'
import { isPushEndpoint, vapidKeys } from '@/lib/web-push'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const bytes = (length: number) => z.string().max(200).refine(v => Buffer.from(v, 'base64url').length === length, 'Not a push key')
const device = z.object({
  endpoint: z.string().max(2048).refine(isPushEndpoint, 'Not a known push service'),
  auth: bytes(16),
})
const newDevice = device.extend({ p256dh: bytes(65) })

const invalid = () => NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
/** Whether pushes can be sent: the keys are set and draft_push_turns exists (20270103150000, not in the generated types). */
async function canSend(): Promise<boolean> {
  if (!vapidKeys()) return false
  const { error } = await (createServiceRoleClient() as unknown as SupabaseClient).from('draft_push_turns').select('turn').limit(1)
  return !error
}

/** Whether the page may offer push alerts at all. Says nothing about why not. */
export const GET = guarded('PushSubscribeAPI', async () =>
  NextResponse.json({ enabled: await canSend() }, { headers: { 'Cache-Control': 'no-store' } }))

/** Saves this device for the signed-in account; an address that was another account's becomes this one's. */
export const POST = guarded('PushSubscribeAPI', async (request: Request) => {
  // Never the guest cookie: it is the caller's own text, so anyone could ask for another guest's alerts.
  const { userId } = await auth()
  if (!userId) return NextResponse.json({ error: 'Sign in to get alerts on this device.' }, { status: 401 })
  const parsed = newDevice.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return invalid()
  if (!await canSend()) return NextResponse.json({ error: 'Push alerts are not available.' }, { status: 503 })
  const { error } = await createServiceRoleClient().from('push_subscriptions')
    .upsert({ ...parsed.data, user_id: userId, platform: 'web', updated_at: new Date().toISOString() }, { onConflict: 'endpoint' })
  if (error) throw new Error(error.message)
  // Alerts go to the newest MAX_DEVICES only, so older rows are never used.
  const { data: unused } = await createServiceRoleClient().from('push_subscriptions')
    .select('id').eq('user_id', userId).order('updated_at', { ascending: false }).range(MAX_DEVICES, MAX_DEVICES + 99)
  if (unused?.length) await createServiceRoleClient().from('push_subscriptions').delete().eq('user_id', userId).in('id', unused.map(d => d.id))
  return NextResponse.json({ success: true })
})

/**
 * Removes this device. Needs no session, because signing out is when it is called: the device proves itself with
 * the `auth` secret, which only it and our server hold.
 */
export const DELETE = guarded('PushSubscribeAPI', async (request: Request) => {
  const parsed = device.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return invalid()
  const { error } = await createServiceRoleClient().from('push_subscriptions')
    .delete().eq('endpoint', parsed.data.endpoint).eq('auth', parsed.data.auth)
  if (error) throw new Error(error.message)
  return NextResponse.json({ success: true })
})

import { supabase, prepareRealtimeAuth } from './supabase'

/** Reuse page channels; temporary cross-page senders own and clean up only their channel. */
export async function broadcastLeagueUpdate(topic: string, payload: Record<string, unknown>): Promise<void> {
  const db = supabase
  if (!db) return
  const message = { type: 'broadcast' as const, event: 'trade_update', payload }
  const existing = () => db.getChannels().find(channel => channel.topic === `realtime:${topic}`)
  const sendExisting = async (channel: NonNullable<ReturnType<typeof existing>>) => {
    // A page may still be joining. Give it the same bounded window as a temporary sender.
    const deadline = Date.now() + 5000
    while ((channel.state as string) === 'joining' && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    if ((channel.state as string) === 'joined') await channel.send(message)
  }
  const live = existing()
  if (live) return sendExisting(live)
  const auth = await prepareRealtimeAuth()
  if (auth.signedIn && !auth.token) return
  // Auth awaits: a page or another sender may have created the topic meanwhile.
  const joinedMeanwhile = existing()
  if (joinedMeanwhile) return sendExisting(joinedMeanwhile)
  const channel = db.channel(topic, { config: { private: true } })
  await new Promise<void>((resolve, reject) => {
    let finished = false
    let sending = false
    const finish = (error?: unknown) => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      void Promise.resolve(db.removeChannel(channel)).catch(() => {})
      if (error) reject(error)
      else resolve()
    }
    const timer = setTimeout(() => finish(), 5000)
    try {
      channel.subscribe(status => {
        if (finished) return
        if (status === 'SUBSCRIBED' && !sending) {
          sending = true
          void channel.send(message).then(() => finish(), finish)
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          finish()
        }
      })
    } catch (error) { finish(error) }
  })
}

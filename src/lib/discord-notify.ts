/**
 * 'turn' posts nothing to Discord: it only alerts the coach whose turn it is (draft-push.ts). 'draft' does both.
 * Fire-and-forget: asks the server to post a change to Discord if the draft
 * or league has a webhook. Never awaited and never throws, so a Discord
 * problem cannot slow or fail a pick, a result or a trade.
 */
export function notifyDiscord(kind: 'draft' | 'turn' | 'match' | 'trade' | 'waiver', id: string): void {
  if (typeof window === 'undefined' || !id) return
  void fetch('/api/discord/notify', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind, id }),
    keepalive: true,
  }).catch(() => {})
}

/**
 * Names one attempt to create a room, so the server can tell a retry (the same token: it answers with the room the
 * first request made) from a second room with the same settings (another token). A changed setup is another attempt.
 * Kept in the tab for a reload, without the password.
 */
interface Attempt { token: string; body: string }
/** What this page sent last, password included: in memory only. */
const sent = new Map<string, Attempt>()
const keyOf = (userId: string, form: string) => `create-attempt:${userId}:${form}`

function readSaved(key: string): Attempt | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Partial<Attempt> | null
    return typeof saved?.token === 'string' && typeof saved.body === 'string' ? { token: saved.token, body: saved.body } : null
  } catch { return null }
}

/** The token to send with this body: the open attempt's when nothing has changed since, else a new one. */
export function attemptToken(userId: string, form: string, body: object): string {
  const key = keyOf(userId, form)
  const full = JSON.stringify(body)
  const { password, ...rest } = body as { password?: string | null }
  const open = JSON.stringify(rest)
  const before = sent.get(key)
  // After a reload nobody can tell whether the password is still the same, so a body with one starts a new attempt.
  const saved = before || password ? null : readSaved(key)
  const token = before?.body === full ? before.token : saved?.body === open ? saved.token : crypto.randomUUID()
  sent.set(key, { token, body: full })
  try { sessionStorage.setItem(key, JSON.stringify({ token, body: open })) } catch { /* storage blocked: a reload starts a new attempt */ }
  return token
}

/** The room is made: the same settings sent again now mean another room. */
export function attemptDone(userId: string, form: string, token: string): void {
  const key = keyOf(userId, form)
  if (sent.get(key)?.token === token) sent.delete(key)
  try { if (readSaved(key)?.token === token) sessionStorage.removeItem(key) } catch { /* storage blocked */ }
}

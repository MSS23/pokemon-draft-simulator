/**
 * Names one attempt to create a room, so the server can tell a retry (the same token) from a second room with the same
 * settings (another token). The server keys a room by this token together with the whole request, the password included
 * (src/lib/room-create.ts), so a changed setup is another room without the browser keeping anything of it. The token is
 * random, lasts until the room is made, and stays in the tab for a reload.
 */
const open = new Map<string, string>() // for a browser that blocks storage
const keyOf = (userId: string, form: string) => `create-attempt:${userId}:${form}`

function readSaved(key: string): string | undefined {
  try {
    const token: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null')?.token
    return typeof token === 'string' ? token : undefined
  } catch { return undefined }
}

/** The open attempt's token, or a new one. */
export function attemptToken(userId: string, form: string): string {
  const key = keyOf(userId, form)
  const token = open.get(key) ?? readSaved(key) ?? crypto.randomUUID()
  open.set(key, token)
  try { sessionStorage.setItem(key, JSON.stringify({ token })) } catch { /* storage blocked: a reload starts a new attempt */ }
  return token
}

/** The room is made: the same settings sent again now mean another room. */
export function attemptDone(userId: string, form: string, token: string): void {
  const key = keyOf(userId, form)
  if (open.get(key) === token) open.delete(key)
  try { if (readSaved(key) === token) sessionStorage.removeItem(key) } catch { /* storage blocked */ }
}

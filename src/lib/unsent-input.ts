/**
 * Input that was typed but not sent, kept in this browser so a reload or a closed tab does not lose it. The key holds
 * the account, so another account never loads it and it is still there after an expired session. Signed out, nothing
 * is kept. Never store a password or a webhook here.
 */
export const unsentKey = (userId: string, form: string) => `unsent:${userId}:${form}`

export function readUnsent(userId: string | null | undefined, form: string): unknown {
  if (!userId) return null
  try { return JSON.parse(localStorage.getItem(unsentKey(userId, form)) ?? 'null') } catch { return null }
}

/** `null` removes it: the user starts over, or there is nothing left to send. After sending, use clearSent. */
export function saveUnsent(userId: string | null | undefined, form: string, input: object | null): void {
  if (!userId) return
  try {
    if (input) localStorage.setItem(unsentKey(userId, form), JSON.stringify(input))
    else localStorage.removeItem(unsentKey(userId, form))
  } catch { /* storage full or blocked: the form still works, a reload starts over */ }
}

/** `sent` has arrived: removes the save of exactly that. What was typed since, here or in another tab, stays. */
export function clearSent(userId: string | null | undefined, form: string, sent: object): void {
  if (!userId) return
  try {
    if (localStorage.getItem(unsentKey(userId, form)) === JSON.stringify(sent)) localStorage.removeItem(unsentKey(userId, form))
  } catch { /* storage blocked: there is no save */ }
}

/** `saved` in the shape of `initial`: a part of another type (an older version, a damaged save) falls back to the initial one. */
export function inShapeOf<T>(initial: T, saved: unknown): T {
  if (initial === null || initial === undefined) return (saved ?? initial) as T
  if (typeof saved !== typeof initial || saved === null || Array.isArray(saved) !== Array.isArray(initial)) return initial
  const keys = typeof initial === 'object' && !Array.isArray(initial) ? Object.keys(initial) : []
  if (!keys.length) return saved as T // a plain value, a list, or a record with free keys
  return Object.fromEntries(keys.map((key) => [key, inShapeOf(initial[key as keyof T], (saved as Record<string, unknown>)[key])])) as T
}

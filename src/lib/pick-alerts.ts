/** The pick-alert switch: one per account, kept in this browser, on unless switched off. */
const key = (userId: string) => `draft:pick-alerts:${userId}`

export function readPickAlerts(userId: string): boolean {
  try { return localStorage.getItem(key(userId)) !== 'off' } catch { return true }
}

export function savePickAlerts(userId: string, on: boolean): void {
  try { localStorage.setItem(key(userId), on ? 'on' : 'off') } catch { /* blocked storage: this visit only */ }
}

/** Android buzzes; iOS Safari and most desktops have no vibrate(). */
export function vibrate(pattern: number | number[]): void {
  try { navigator.vibrate?.(pattern) } catch { /* not allowed here */ }
}

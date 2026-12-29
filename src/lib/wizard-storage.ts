/** Where the "Start a league" wizard is saved for the tab. Kept apart from league-wizard so the auth provider stays light. */

/** sessionStorage only: the state can hold a Discord webhook, which is a secret. */
export const WIZARD_KEY = 'start-league:v1'

/** Account the saved state belongs to; null when it is nobody's yet, missing or unreadable. */
export function savedWizardOwner(): string | null {
  try {
    const owner: unknown = JSON.parse(sessionStorage.getItem(WIZARD_KEY) ?? 'null')?.owner
    return typeof owner === 'string' ? owner : null
  } catch {
    return null
  }
}

export function saveWizard(state: object, owner: string | null): void {
  try { sessionStorage.setItem(WIZARD_KEY, JSON.stringify({ ...state, owner })) } catch { /* storage blocked: it still works, a refresh starts over */ }
}

/**
 * Hands the saved state (JSON) to this account, or to a signed-out visitor (null). State made before signing in
 * becomes the account's; state of another account, or of one that has signed out, is deleted.
 */
export function claimWizard(userId: string | null): string | null {
  try {
    const owner = savedWizardOwner()
    if (owner && owner !== userId) sessionStorage.removeItem(WIZARD_KEY)
    const json = sessionStorage.getItem(WIZARD_KEY)
    if (json && userId && !owner) saveWizard(JSON.parse(json), userId)
    return json
  } catch {
    return null
  }
}

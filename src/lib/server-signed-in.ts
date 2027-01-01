import { auth } from '@clerk/nextjs/server'

/** Whether the request has a Clerk session, for the first render only; null when Clerk cannot say. Never an access check. */
export const signedInOnServer = (): Promise<boolean | null> => auth().then(a => !!a.userId, () => null)

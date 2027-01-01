import { auth } from '@clerk/nextjs/server'

/** The account of the request ('' = signed out), for the first render only; null when Clerk cannot say. Never an access check. */
export const accountOnServer = (): Promise<string | null> => auth().then(a => a.userId ?? '', () => null)

/** Whether the request has a Clerk session, under the same limits. */
export const signedInOnServer = (): Promise<boolean | null> => accountOnServer().then(id => id === null ? null : !!id)

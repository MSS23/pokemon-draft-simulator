import type { Breadcrumb, ErrorEvent } from '@sentry/nextjs'

/** User, guest and row ids that a few messages spell out. */
const IDS = /\b(?:user_\w+|guest-[\w-]+|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})/gi

/** For beforeBreadcrumb: console lines repeat the logged context. Not in beforeSend, which transactions skip. */
export const isConsoleCrumb = (crumb: Breadcrumb) => crumb.category === 'console'

/**
 * Console captures (captureConsoleIntegration) carry whatever was logged: createLogger writes its
 * context, user ids included, into the message. Only the scope and the fixed text leave the server;
 * the rest stays in the Vercel logs. An Error among the arguments is reported as an exception as usual.
 */
export function scrubConsoleEvent(event: ErrorEvent): ErrorEvent {
  const args = event.extra?.arguments
  if (event.extra) delete event.extra.arguments
  if (event.logger !== 'console' || event.message === undefined) return event
  event.message = 'console.error (see the server logs)'
  try {
    const { scope, message } = JSON.parse(String((args as unknown[])[0]))
    if (scope && message) event.message = `[${scope}] ${message}`.replace(IDS, '[id]')
  } catch {
    // Not written by createLogger.
  }
  return event
}

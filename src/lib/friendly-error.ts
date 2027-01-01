/**
 * Text safe to show in a toast. Our own service errors are short sentences and
 * pass through; database, network and auth internals are replaced by `fallback`.
 */
const TECHNICAL = /PGRST|JSON object requested|JWT|violates|constraint|relation |function |column |schema|syntax|permission denied for|Failed to fetch|Loading (?:CSS )?chunk|NetworkError|TypeError|undefined|null value|\bat \w+ \(|[a-z]+_[a-z]+_[a-z]+/i

export function friendlyError(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message.trim() : ''
  if (!message || message.length > 160 || TECHNICAL.test(message)) return fallback
  return message
}

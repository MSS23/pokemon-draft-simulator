/**
 * User-typed text as one safe line: control characters and line breaks become a space, bidi
 * overrides and half emoji (which Postgres refuses) are dropped, and the length is capped.
 * Not trimmed: it runs on every keystroke.
 */
export const oneLine = (value: unknown, max: number): string =>
  (typeof value === 'string' ? value : '')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/[\u202A-\u202E\u2066-\u2069]/g, '')
    .slice(0, max)
    .replace(/\p{Cs}/gu, '')

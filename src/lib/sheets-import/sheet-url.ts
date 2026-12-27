/**
 * Google Sheets link -> CSV export URL, and which redirect hops the proxy may
 * follow. Pure, shared by /api/sheets and its tests.
 */

export const PRIVATE_SHEET_MESSAGE =
  'This sheet is private. In Google Sheets choose Share → Anyone with the link can view, then try again.'

export type SheetUrlResult = { ok: true; exportUrl: string } | { ok: false; error: string }

const SHEET_PATH = /^\/spreadsheets\/d\/([a-zA-Z0-9_-]{10,100})(?:\/|$)/
const PUBLISHED_PATH = /^\/spreadsheets\/d\/e\/([a-zA-Z0-9_-]{10,200})(?:\/|$)/

export function sheetExportUrl(input: string): SheetUrlResult {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return { ok: false, error: 'Paste the full Google Sheets link (https://docs.google.com/spreadsheets/d/…).' }
  }
  if (url.protocol !== 'https:') return { ok: false, error: 'The link must start with https://.' }
  if (url.hostname !== 'docs.google.com' || url.port || url.username || url.password) {
    return { ok: false, error: 'The link must be a Google Sheets link on docs.google.com.' }
  }
  const gid = url.searchParams.get('gid') ?? new URLSearchParams(url.hash.slice(1)).get('gid')
  const tab = gid && /^\d{1,12}$/.test(gid) ? `&gid=${gid}` : ''

  // "Publish to the web" links: /spreadsheets/d/e/<published id>/pubhtml
  const published = url.pathname.match(PUBLISHED_PATH)
  if (published) return { ok: true, exportUrl: `https://docs.google.com/spreadsheets/d/e/${published[1]}/pub?output=csv${tab}` }
  const sheet = url.pathname.match(SHEET_PATH)
  if (!sheet) return { ok: false, error: 'Could not find the sheet ID in that link. Copy the link from Share in Google Sheets.' }
  return { ok: true, exportUrl: `https://docs.google.com/spreadsheets/d/${sheet[1]}/export?format=csv${tab}` }
}

/** Google sends the export through its own content hosts; anything else is refused. */
export function isAllowedSheetHop(url: URL): boolean {
  return url.protocol === 'https:' && !url.port && !url.username
    && (url.hostname === 'docs.google.com' || url.hostname.endsWith('.googleusercontent.com'))
}

/** A redirect to Google sign-in means the sheet is not shared publicly. */
export function isGoogleLogin(url: URL): boolean {
  return url.hostname === 'accounts.google.com' || /\/(ServiceLogin|signin|accounts)\b/i.test(url.pathname)
}

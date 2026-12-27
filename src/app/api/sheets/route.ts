import { NextRequest, NextResponse } from 'next/server'
import { decodeCSVBytes } from '@/lib/csv-parser'
import { PRIVATE_SHEET_MESSAGE, isAllowedSheetHop, isGoogleLogin, sheetExportUrl } from '@/lib/sheets-import/sheet-url'

/**
 * Proxy endpoint to fetch a Google Sheets document as CSV.
 * Needed because Google Sheets export URLs are blocked by CORS in the browser.
 * Only docs.google.com links, only redirects to Google's own hosts, 10 s and
 * 2 MB at most. A sign-in redirect or an HTML page means the sheet is private.
 *
 * GET /api/sheets?url=<google-sheets-url>  ->  { csv } | { error }
 */

const MAX_BYTES = 2 * 1024 * 1024
const TIMEOUT_MS = 10_000
const MAX_REDIRECTS = 3

const fail = (error: string, status: number) => NextResponse.json({ error }, { status })
const TOO_BIG = 'This sheet is larger than 2 MB. Export only the tab you need, or paste it instead.'

class TooLarge extends Error {}

/** Reads the body, stopping as soon as it passes MAX_BYTES. */
async function readCapped(response: Response): Promise<Uint8Array> {
  const reader = response.body?.getReader()
  if (!reader) return new Uint8Array(await response.arrayBuffer())
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_BYTES) {
      await reader.cancel().catch(() => {})
      throw new TooLarge()
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

export async function GET(request: NextRequest) {
  const input = request.nextUrl.searchParams.get('url')
  if (!input) return fail('Missing url parameter', 400)
  const parsed = sheetExportUrl(input)
  if (!parsed.ok) return fail(parsed.error, 400)

  const signal = AbortSignal.timeout(TIMEOUT_MS)
  try {
    let url = new URL(parsed.exportUrl)
    let response: Response
    for (let hop = 0; ; hop++) {
      response = await fetch(url, { redirect: 'manual', signal, headers: { 'User-Agent': 'DraftPokemon/1.0' } })
      if (response.status < 300 || response.status >= 400) break
      const location = response.headers.get('location')
      if (!location) return fail('Google Sheets sent an empty redirect. Try again.', 502)
      const next = new URL(location, url)
      if (isGoogleLogin(next)) return fail(PRIVATE_SHEET_MESSAGE, 403)
      if (!isAllowedSheetHop(next)) return fail('Google Sheets redirected somewhere unexpected, so the sheet was not loaded.', 502)
      if (hop >= MAX_REDIRECTS) return fail('Google Sheets redirected too many times. Try again.', 502)
      url = next
    }

    if (response.status === 401 || response.status === 403) return fail(PRIVATE_SHEET_MESSAGE, 403)
    if (response.status === 404) return fail('Sheet not found. Check the link and that the tab still exists.', 404)
    if (!response.ok) return fail(`Google Sheets answered HTTP ${response.status}. Try again in a minute.`, 502)
    if (Number(response.headers.get('content-length') ?? 0) > MAX_BYTES) return fail(TOO_BIG, 413)
    // Google answers a private sheet with its sign-in page instead of CSV.
    if (/text\/html/i.test(response.headers.get('content-type') ?? '')) return fail(PRIVATE_SHEET_MESSAGE, 403)

    const csv = decodeCSVBytes(await readCapped(response))
    if (/^\s*(<!doctype html|<html)/i.test(csv)) return fail(PRIVATE_SHEET_MESSAGE, 403)
    return NextResponse.json({ csv })
  } catch (error) {
    if (error instanceof TooLarge) return fail(TOO_BIG, 413)
    if (signal.aborted) return fail('Google Sheets took longer than 10 seconds. Try again, or paste the sheet instead.', 504)
    return fail('Could not reach Google Sheets. Try again, or paste the sheet instead.', 502)
  }
}

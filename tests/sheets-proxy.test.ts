// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { GET } from '@/app/api/sheets/route'

const SHEET = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abc/edit#gid=42'
const EXPORT = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-abc/export?format=csv&gid=42'
const PRIVATE = 'This sheet is private. In Google Sheets choose Share → Anyone with the link can view, then try again.'

const fetchMock = vi.fn()
const call = (url: string) => GET(new NextRequest(`http://localhost/api/sheets?url=${encodeURIComponent(url)}`))
const redirect = (location: string, status = 307) => new Response(null, { status, headers: { location } })
const csvResponse = (body: BodyInit, headers: Record<string, string> = {}) =>
  new Response(body, { status: 200, headers: { 'content-type': 'text/csv; charset=utf-8', ...headers } })

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('GET /api/sheets', () => {
  it.each([
    ['a lookalike host', 'https://docs.google.com.evil.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/edit'],
    ['another host with the path', 'https://evil.com/docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/edit'],
    ['plain http', 'http://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/edit'],
    ['credentials in the link', 'https://me@docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/edit'],
    ['a missing sheet id', 'https://docs.google.com/spreadsheets/u/0/'],
    ['not a URL', 'docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp'],
  ])('refuses %s without fetching', async (_label, url) => {
    const res = await call(url)
    expect(res.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('exports the chosen tab as CSV, following Google redirects to googleusercontent.com', async () => {
    fetchMock
      .mockResolvedValueOnce(redirect('https://doc-0s-sheets.googleusercontent.com/export/abc?format=csv'))
      .mockResolvedValueOnce(csvResponse('Pokemon,Points\nGarchomp,18\n'))
    const res = await call(SHEET)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ csv: 'Pokemon,Points\nGarchomp,18\n' })
    expect(String(fetchMock.mock.calls[0][0])).toBe(EXPORT)
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'manual' })
    expect(String(fetchMock.mock.calls[1][0])).toBe('https://doc-0s-sheets.googleusercontent.com/export/abc?format=csv')
  })

  it('reports a sign-in redirect as a private sheet', async () => {
    fetchMock.mockResolvedValueOnce(redirect('https://accounts.google.com/ServiceLogin?continue=x', 302))
    const res = await call(SHEET)
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: PRIVATE })
  })

  it('reports an HTML page instead of CSV as a private sheet', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<!DOCTYPE html><html>Sign in</html>', { status: 200, headers: { 'content-type': 'text/html' } }))
    expect((await call(SHEET)).status).toBe(403)
    fetchMock.mockResolvedValueOnce(csvResponse('<html><body>Sign in</body></html>'))
    const res = await call(SHEET)
    expect(res.status).toBe(403)
    expect((await res.json()).error).toBe(PRIVATE)
  })

  it('refuses a redirect to a host that is not Google', async () => {
    fetchMock.mockResolvedValueOnce(redirect('https://evil.example/steal.csv'))
    const res = await call(SHEET)
    expect(res.status).toBe(502)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stops after a few redirects', async () => {
    fetchMock.mockResolvedValue(redirect('https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/export?format=csv'))
    expect((await call(SHEET)).status).toBe(502)
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('refuses a body over 2 MB, whether or not Content-Length says so', async () => {
    fetchMock.mockResolvedValueOnce(csvResponse('x', { 'content-length': String(3 * 1024 * 1024) }))
    expect((await call(SHEET)).status).toBe(413)

    const chunk = new Uint8Array(512 * 1024).fill(97)
    let sent = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += 1
        if (sent > 20) controller.close()
        else controller.enqueue(chunk)
      },
    })
    fetchMock.mockResolvedValueOnce(csvResponse(stream))
    const res = await call(SHEET)
    expect(res.status).toBe(413)
    expect(sent).toBeLessThan(10)
  })

  it('maps a missing sheet to 404', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 404 }))
    expect((await call(SHEET)).status).toBe(404)
  })
})

// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { GET, PUT } from '@/app/api/user/prep/route'

let userId: string | null
const query = {
  from: vi.fn().mockReturnThis(), insert: vi.fn().mockReturnThis(),
  update: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(),
  match: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), like: vi.fn().mockReturnThis(), maybeSingle: vi.fn(),
}
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId }) }))
vi.mock('@/lib/supabase-server', () => ({ createServiceRoleClient: () => query }))
const key = 'prep:league:user_me:doc-notes:one:two'
const owner = { user_id: 'user_me', notebook_key: key }
const book = { value: { plan: 'private', leads: '', mons: {} } }
const get = (k = key) => GET(new Request('https://example.org?key=' + k))
const put = (version: number, k = key, value: unknown = book) => PUT(new Request('https://example.org', {
  method: 'PUT', body: JSON.stringify({ key: k, version, book: value }),
}))

beforeEach(() => {
  vi.clearAllMocks()
  userId = 'user_me'
  query.maybeSingle.mockResolvedValue({ data: null })
})

it('refuses unauthenticated and cross-account reads and writes before DB access', async () => {
  for (const [id, status] of [[null, 401], ['user_else', 403]] as const) {
    userId = id
    expect((await get()).status).toBe(status)
    expect((await put(0)).status).toBe(status)
  }
  expect(query.from).not.toHaveBeenCalled()
})

it('scopes a draft read to the authenticated owner and prevents caching', async () => {
  const draft = key.replace('prep:', 'prep:draft:')
  const result = await get(draft)
  expect(result.headers.get('cache-control')).toContain('no-store')
  expect(query.match).toHaveBeenCalledWith({ ...owner, notebook_key: draft })
  expect(await result.json()).toEqual({ version: 0, book: null })
})

it('stores new prep records once and rejects duplicate inserts', async () => {
  query.maybeSingle.mockResolvedValueOnce({ data: { version: 1, book } })
  expect((await put(0)).status).toBe(200)
  expect(query.insert).toHaveBeenCalledWith({ ...owner, version: 1, book })
  query.maybeSingle.mockResolvedValueOnce({ error: { code: '23505' } })
  expect((await put(0)).status).toBe(409)
})

it('returns only the current owner’s prep record on concurrent edits', async () => {
  query.maybeSingle.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: { version: 4, book } })
  const result = await put(2)
  expect(query.update).toHaveBeenCalledWith({ version: 3, book })
  expect(query.eq).toHaveBeenCalledWith('version', 2)
  expect(query.match.mock.calls).toEqual([[owner], [owner]])
  expect(result.status).toBe(409)
  expect(await result.json()).toEqual({ book, version: 4 })
})

it('rejects malformed or oversized writes', async () => {
  expect((await put(0, key, {})).status).toBe(400)
  expect((await put(0, key, 'x'.repeat(140000))).status).toBe(413)
  expect(query.from).not.toHaveBeenCalled()
})

const scoutingBook = {
  v: 1,
  notes: { p1: { item: 'Leftovers', ability: '', tera: 'Steel', moves: ['Protect', '', '', ''], weeks: { 3: { brought: true, note: 'Led it' }, 52: { brought: true, note: '' } } } },
  applied: { p1: { item: 'Leftovers', moves: ['Protect'], seen: { moves: ['Protect'], abilities: [] }, previous: [{ moves: [], seen: { moves: [], abilities: [] } }] } },
}

it('refuses an oversized or malformed scouting book', async () => {
  const note = scoutingBook.notes.p1
  for (const bad of [
    { ...note, moves: ['a', 'b', 'c', 'd', 'e'] },
    { ...note, item: 'x'.repeat(41) },
    { ...note, weeks: { 3: { brought: true, note: 'x'.repeat(201) } } },
    { ...note, weeks: { 53: { brought: true, note: '' } } },
    { ...note, extra: true },
  ]) expect((await put(0, 'prep:league:user_me:scouting:one:two', { value: { ...scoutingBook, notes: { p1: bad } } })).status).toBe(400)
  expect(query.from).not.toHaveBeenCalled()
})

it('refuses an oversized or malformed threat book or trainer record', async () => {
  const [threats, trainer] = ['prep:league:user_me:threats:one:two', 'prep:account:user_me:trainer']
  const pair = { rating: 'risky', note: 'ok', pins: ['A Tackle vs B: 1%–2% (Guaranteed 50HKO)'] }
  for (const bad of [
    { ...pair, rating: 'threat' }, { ...pair, note: 'x'.repeat(141) }, { ...pair, note: 'a\nb' }, { ...pair, extra: 1 },
    { ...pair, pins: Array(7).fill('x') }, { ...pair, pins: ['x'.repeat(161)] },
  ]) expect((await put(0, threats, { value: { v: 1, pairs: { 'm|t': bad } } })).status).toBe(400)
  expect((await put(0, threats, { value: { v: 1, pairs: { nope: pair } } })).status).toBe(400)
  expect((await put(0, trainer, { value: { player: 'x' } })).status).toBe(400)
  expect((await put(0, 'prep:account:user_else:trainer', { value: {} })).status).toBe(403)
  expect(query.from).not.toHaveBeenCalled()
  query.maybeSingle.mockResolvedValue({ data: { version: 1, book: {} } })
  expect((await put(0, threats, { value: { v: 1, pairs: { 'm|t': pair } } })).status).toBe(200)
  expect((await put(0, trainer, { value: { player: 'Ash', profile: '', playerId: '', battleTeam: '' } })).status).toBe(200)
})

it('isolates game notes and validates the expected value per editor', async () => {
  expect((await get('prep:league:user_me:games:one:two:practice')).status).toBe(400)
  expect((await put(0, key, { value: [] })).status).toBe(400)
  expect(query.from).not.toHaveBeenCalled()
  for (const [suffix, value] of Object.entries({
    team: 'one', opponent: 'two', speed: { showAll: true },
    'practice:one:two': { field: ['', '', '', ''], actions: [{}, {}, {}, {}], history: [], note: 'Turn 1' },
    'sets:one': [{ name: 'Arbok', moves: ['Protect'], evs: {}, ivs: {} }],
    'build:one:two': { chosen: ['one'] }, 'calc:one:two': { move: 'Protect' },
    'speed-overrides:one:two': { p1: { spe: 252, nature: 'Jolly', item: 'Choice Scarf' } },
    'scouting:one:two': scoutingBook,
  })) {
    query.maybeSingle.mockResolvedValueOnce({ data: { version: 1, book: { value } } })
    expect((await put(0, 'prep:league:user_me:' + suffix, { value })).status).toBe(200)
  }
})

it('keeps video bookmarks to their account and refuses malformed ones', async () => {
  const vod = 'prep:league:user_me:vod:match-1'
  const mark = { at: 754, note: 'Tailwind turn 3' }
  const book = (id: string, marks: unknown) => ({ value: { v: 1, videos: { [id]: marks } } })
  for (const bad of [
    book('short', [mark]), book('https://evil', [mark]), book('mfPbV4Ox1bc', []), book('mfPbV4Ox1bc', Array(51).fill(mark)),
    ...[{ ...mark, at: -1 }, { ...mark, at: 1.5 }, { ...mark, at: 43201 }, { ...mark, at: '5' }, { ...mark, note: 'a\nb' }, { ...mark, note: 'x'.repeat(141) }, { ...mark, extra: 1 }].map(m => book('mfPbV4Ox1bc', [m])),
  ]) expect((await put(0, vod, bad)).status).toBe(400)
  expect((await put(0, 'prep:league:user_else:vod:match-1', book('mfPbV4Ox1bc', [mark]))).status).toBe(403)
  expect((await get('prep:league:user_else:vod:match-1')).status).toBe(403)
  expect(query.from).not.toHaveBeenCalled()
  query.maybeSingle.mockResolvedValue({ data: { version: 1, book: {} } })
  expect((await put(0, vod, book('mfPbV4Ox1bc', [mark]))).status).toBe(200)
})

it('a full account creates nothing new but still saves what it has', async () => {
  query.like.mockResolvedValue({ count: 2000 })
  expect((await put(0)).status).toBe(413)
  expect(query.insert).not.toHaveBeenCalled()
  query.maybeSingle.mockResolvedValueOnce({ data: { version: 3, book } })
  expect((await put(2)).status).toBe(200)
  query.like.mockReset().mockReturnThis()
})

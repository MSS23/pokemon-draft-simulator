/** PNG share cards: what is drawn, text cleaning, and a sprite that will not load. */
import { describe, expect, it, vi } from 'vitest'
import { cardAlt, cardFileName, cardMons, cardText, cardTitle, drawCard, initials, loadSprite, type CardContext, type MatchupCard, type PlayoffCard, type RecapCard, type Sprite, type StandingsCard } from '@/lib/share-card'

/** Records text and images; every character is 8 wide. */
function recorder(drawImage: () => void = () => {}) {
  const texts: string[] = []
  const images: unknown[] = []
  let arcs = 0
  const noop = () => {}
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'middle', globalAlpha: 1,
    fillRect: noop, beginPath: noop, moveTo: noop, lineTo: noop, closePath: noop, fill: noop, stroke: noop,
    arc: () => { arcs += 1 },
    measureText: (t: string) => ({ width: [...t].length * 8 }),
    fillText: (t: string) => { texts.push(t) },
    drawImage: (img: unknown) => { drawImage(); images.push(img) },
  } as unknown as CardContext
  return { ctx, texts, images, arcs: () => arcs }
}
const img: Sprite = { naturalWidth: 96, naturalHeight: 48 }
const matchup: MatchupCard = {
  kind: 'matchup', league: 'Rage League', week: 3,
  home: { name: 'Alpha', record: '2-0', color: '#3b82f6', mons: [{ id: '445', name: 'garchomp', captain: true }, { id: '727', name: 'incineroar' }] },
  away: { name: 'Bravo', record: '1-1', color: '#f43f5e', mons: [{ id: '10035', name: 'charizard-mega-y' }] },
}
const standings: StandingsCard = {
  kind: 'standings', league: 'Rage League', week: 3,
  teams: Array.from({ length: 10 }, (_, i) => ({ name: `Team ${i + 1}`, record: `${9 - i}-${i}`, diff: 5 - i, color: '#3b82f6' })),
  leaders: ['garchomp', 'incineroar', 'rillaboom', 'milotic'].map((name, i) => ({ id: `${i}`, name, team: 'Alpha', kos: 9 - i, diff: 3 - i })),
}

describe('text', () => {
  it('drops control characters, line breaks and bidi tricks, and caps the length', () => {
    expect(cardText(' Team\nRocket\u0000\u202E  <b>x</b> ')).toBe('Team Rocket <b>x</b>')
    expect(cardText('x'.repeat(500))).toHaveLength(60)
  })
  it('draws hostile names as plain cleaned text', () => {
    const r = recorder()
    drawCard(r.ctx, { ...matchup, home: { ...matchup.home, name: '<img src=x>\r\nEvil\u0007' } }, new Map())
    expect(r.texts).toContain('<img src=x> Evil (2-0)')
    expect(r.texts.join('')).not.toMatch(/\p{Cc}/u)
  })
  it('makes a safe file name', () => {
    expect(cardFileName({ ...matchup, home: { ...matchup.home, name: '../Équipe "1"\n' } })).toBe('week-3-e-quipe-1-vs-bravo.png')
  })
  it('makes initials', () => expect(['garchomp', 'charizard-mega-y'].map(initials)).toEqual(['GA', 'MC']))
})

describe('matchup card', () => {
  it('names the week, both teams with records, every Pokemon and the watermark', () => {
    const r = recorder()
    drawCard(r.ctx, matchup, new Map([['445', img], ['727', img], ['10035', img]]))
    expect(cardTitle(matchup)).toBe('Week 3 · Alpha (2-0) vs Bravo (1-1)')
    for (const t of ['Rage League · Week 3', 'Alpha (2-0)', 'Bravo (1-1)', 'Garchomp', 'Incineroar', 'Mega Charizard Y', 'Tera Captain', 'draftpokemon.com']) expect(r.texts).toContain(t)
    expect(r.images).toHaveLength(3)
    expect(r.arcs()).toBe(2) // the captain's crown and the legend's
  })
  it('leaves out a record that is not known, and the legend without captains', () => {
    const r = recorder()
    drawCard(r.ctx, { ...matchup, home: { ...matchup.home, record: '', mons: [] } }, new Map())
    expect(r.texts).toContain('Alpha')
    expect(r.texts).toContain('No Pokémon drafted')
    expect(r.texts).not.toContain('Tera Captain')
  })
})

describe('standings card', () => {
  it('shows eight teams and three leaders', () => {
    const r = recorder()
    drawCard(r.ctx, standings, new Map())
    expect(r.texts).toContain('Team 8')
    expect(r.texts).not.toContain('Team 9')
    expect(r.texts).toContain('+5')
    expect(r.texts).toContain('9 KOs · +3 diff')
    expect(r.texts).not.toContain('Milotic')
  })
  it('says so when there is nothing yet', () => {
    const r = recorder()
    drawCard(r.ctx, { ...standings, teams: [], leaders: [] }, new Map())
    expect(r.texts).toEqual(expect.arrayContaining(['No standings yet', 'No match reports yet']))
  })
})

describe('sprites', () => {
  it('draws initials for a missing, empty or broken image, and never throws', () => {
    for (const [sprites, fail] of [[new Map(), false], [new Map([['445', null]]), false], [new Map([['445', { naturalWidth: 0, naturalHeight: 0 }]]), false], [new Map([['445', img]]), true]] as const) {
      const r = recorder(() => { if (fail) throw new Error('broken') })
      drawCard(r.ctx, matchup, sprites as ReadonlyMap<string, Sprite | null>)
      expect(r.texts).toContain('GA')
      expect(r.images).toHaveLength(0)
    }
  })

  const fake = (works: (url: string) => boolean, seen: string[] = []) => () => {
    const el = { onload: () => {}, onerror: () => {}, crossOrigin: null as string | null, url: '' }
    Object.defineProperty(el, 'src', { set(url: string) {
      expect(el.crossOrigin).toBe('anonymous') // set before src, or the canvas could not be exported
      seen.push(url)
      queueMicrotask(() => (works(url) ? el.onload() : el.onerror()))
    } })
    return el as unknown as HTMLImageElement
  }
  it('tries the next address after a failure, and gives null when all fail', async () => {
    const seen: string[] = []
    expect(await loadSprite({ id: '445', name: 'garchomp' }, fake(url => !url.includes('official-artwork'), seen))).not.toBeNull()
    expect(seen).toHaveLength(2)
    expect(await loadSprite({ id: '445', name: 'garchomp' }, fake(() => false))).toBeNull()
  })
  it('gives up on a host that never answers', async () => {
    vi.useFakeTimers()
    const result = loadSprite({ id: '445', name: 'garchomp' }, () => ({}) as HTMLImageElement)
    await vi.advanceTimersByTimeAsync(7000)
    expect(await result).toBeNull()
    vi.useRealTimers()
  })
})

describe('playoff card', () => {
  const side = (name: string, seed: number, won = false, score?: number) => ({ name, seed, won, score })
  const playoff: PlayoffCard = {
    kind: 'playoff', league: 'Rage\nLeague', champion: { name: 'Evil\u0007 <b>Team</b>\u202E', color: '#3b82f6' },
    mvp: { id: '445', name: 'garchomp', team: 'Alpha\r\nSquad', kos: 7 },
    rounds: [
      { name: 'Semifinals', matches: [[side('Evil\u0007 <b>Team</b>', 1, true, 2), side('Delta', 4, false, 1)], [side('Bravo', 2), side('Charlie', 3)]] },
      { name: 'Finals', matches: [[side('Alpha', 1, true, 2), null]] },
    ],
  }
  it('draws champion, MVP, bracket and footer as clean plain text, with initials when the sprite fails', () => {
    const r = recorder()
    expect(() => drawCard(r.ctx, playoff, new Map([['445', null]]))).not.toThrow()
    for (const t of ['Rage League', 'Season Champion', 'Evil <b>Team</b>', 'Playoffs MVP', 'Garchomp', 'Alpha Squad', '7 KOs', 'GA', 'Semifinals', 'Finals', 'Charlie', 'TBD', 'draftpokemon.com']) expect(r.texts).toContain(t)
    expect(r.texts.join('')).not.toMatch(/[\p{Cc}\p{Bidi_Control}]/u)
    expect(cardFileName(playoff)).toBe('rage-league-season-champion.png')
    expect(cardAlt(playoff)).toContain('Playoffs MVP: Garchomp, 7 KOs.')
  })
  it('survives a sprite that breaks while drawing, and shows only the bracket before the final', () => {
    const broken = recorder(() => { throw new Error('tainted') })
    expect(() => drawCard(broken.ctx, playoff, new Map([['445', img]]))).not.toThrow()
    expect(broken.texts).toContain('GA')
    const open = { ...playoff, champion: null }
    const r = recorder()
    drawCard(r.ctx, open, new Map())
    expect(cardMons(open)).toEqual([])
    expect(r.texts).not.toContain('Season Champion')
    expect(cardTitle(open)).toBe('Rage League · Playoff bracket')
  })
})

describe('draft recap card', () => {
  const recap: RecapCard = {
    kind: 'recap', draft: 'Friday draft', team: { name: 'Alpha', color: '#3b82f6' }, grade: 'B', spent: '95 of 100 points',
    reasons: [{ text: 'Covers Fake Out', good: true }, { text: 'Open to Ice', good: false }, { text: 'Paid 4 points less than the going rate for similar Pokémon in this draft pool', good: true }, { text: 'Fourth reason', good: true }],
    keyPicks: [{ id: '445', name: 'garchomp', note: '35 points' }, { id: '727', name: 'incineroar', note: '25 points' }, { id: '10035', name: 'charizard-mega-y', note: '' }, { id: '1', name: 'bulbasaur', note: '1 point' }],
  }
  it('names the team, its grade, points, three reasons and three key picks', () => {
    const r = recorder()
    drawCard(r.ctx, recap, new Map([['445', img]]))
    for (const t of ['Friday draft · Draft recap', 'Alpha', 'B', '95 of 100 points', 'Covers Fake Out', 'Open to Ice', 'Garchomp', '35 points', 'Mega Charizard Y', 'draftpokemon.com']) expect(r.texts).toContain(t)
    expect(r.texts).not.toContain('Fourth reason')
    expect(r.texts).not.toContain('Bulbasaur')
    expect(r.images).toHaveLength(1)
    expect(cardMons(recap).map(m => m.id)).toEqual(['445', '727', '10035'])
    expect(cardFileName(recap)).toBe('alpha-draft-recap.png')
    expect(cardAlt(recap)).toContain('Draft grade B')
  })
  it('wraps a long reason over two lines and keeps every word', () => {
    const r = recorder()
    drawCard(r.ctx, recap, new Map())
    const at = r.texts.findIndex(t => t.startsWith('Paid 4 points'))
    expect(`${r.texts[at]} ${r.texts[at + 1]}`).toBe(recap.reasons[2].text)
  })
})

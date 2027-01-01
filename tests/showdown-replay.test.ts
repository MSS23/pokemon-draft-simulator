import { describe, expect, it } from 'vitest'
import { shownReplayUrl,
  assignSides,
  cycleCredit,
  parseReplayUrl,
  parseShowdownLog,
  sideKills,
  type ParsedGame,
} from '@/lib/showdown-replay'

// Hand-written logs in the real Showdown protocol (sim/SIM-PROTOCOL.md).
const head = (format: string, gametype: 'singles' | 'doubles', p1: string[], p2: string[], bring?: number) => [
  '|j|☆Luna',
  '|j|☆Kai',
  '|player|p1|Luna|lucas|1312',
  '|player|p2|Kai|cynthia|',
  `|teamsize|p1|${bring ?? p1.length}`,
  `|teamsize|p2|${bring ?? p2.length}`,
  `|gametype|${gametype}`,
  '|gen|9',
  `|tier|${format}`,
  '|rule|Species Clause: Limit one of each Pokémon',
  '|clearpoke',
  ...p1.map(s => `|poke|p1|${s}, L50|`),
  ...p2.map(s => `|poke|p2|${s}, L50|`),
  ...(bring ? [`|teampreview|${bring}`] : ['|teampreview']),
  '|',
  '|t:|1798450000',
  '|start',
]

const kill = (game: ParsedGame, victim: string) => game.events.find(e => e.victim === victim && !e.undoneByRevival)
const mon = (game: ParsedGame, side: 'p1' | 'p2', species: string) => game.teams[side].find(p => p.species === species)!

describe('parseReplayUrl', () => {
  it.each([
    ['https://replay.pokemonshowdown.com/gen9championsvgc2026regmdbo3-2735037835', 'gen9championsvgc2026regmdbo3-2735037835', false],
    ['replay.pokemonshowdown.com/gen9ou-2734809967/', 'gen9ou-2734809967', false],
    ['https://replay.pokemonshowdown.com/gen9ou-2734809967.json', 'gen9ou-2734809967', false],
    ['https://replay.pokemonshowdown.com/gen9ou-2734809967.log', 'gen9ou-2734809967', false],
    ['https://replay.pokemonshowdown.com/gen9ou-2734809967?p2#turn5', 'gen9ou-2734809967', false],
    ['https://replay.pokemonshowdown.com/gen9doublesou-2735010634-0d1hx8a9mtnq6rxa3wbs6gq0c6pw', 'gen9doublesou-2735010634-0d1hx8a9mtnq6rxa3wbs6gq0c6pw', true],
    ['https://replay.pokemonshowdown.com/smogtours-gen9ou-812345', 'smogtours-gen9ou-812345', false],
  ])('accepts %s', (url, id, isPrivate) => {
    const r = parseReplayUrl(url)
    expect(r).toMatchObject({ ok: true, id, isPrivate, jsonUrl: `https://replay.pokemonshowdown.com/${id}.json` })
  })

  it.each([
    'https://evil.com/gen9ou-1',
    'https://replay.pokemonshowdown.com.evil.com/gen9ou-1',
    'https://user@replay.pokemonshowdown.com/gen9ou-1',
    'https://replay.pokemonshowdown.com:8443/gen9ou-1',
    'https://replay.pokemonshowdown.com/../etc/passwd',
    'https://replay.pokemonshowdown.com/a/gen9ou-1',
    'https://replay.pokemonshowdown.com/gen9ou',
    'https://replay.pokemonshowdown.com/',
    'https://127.0.0.1/gen9ou-1',
    'file:///etc/passwd',
    'javascript:alert(1)',
    '',
  ])('rejects %s', (url) => {
    expect(parseReplayUrl(url).ok).toBe(false)
  })

  it('points live battle links at the replay instead', () => {
    const r = parseReplayUrl('https://play.pokemonshowdown.com/battle-gen9ou-2734809967')
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining('live battle') })
  })

  it('allows a custom server only when the league allowlists it', () => {
    expect(parseReplayUrl('https://replays.dawn.psim.us/dawn-gen9ou-123').ok).toBe(false)
    expect(parseReplayUrl('https://replays.dawn.psim.us/dawn-gen9ou-123', ['replay.pokemonshowdown.com', 'replays.dawn.psim.us'])).toMatchObject({ ok: true, host: 'replays.dawn.psim.us' })
    // An IP literal is never allowlistable.
    expect(parseReplayUrl('https://10.0.0.1/gen9ou-1', ['10.0.0.1']).ok).toBe(false)
  })
})

describe('parseShowdownLog: singles', () => {
  const singles = [
    ...head('[Gen 9] OU', 'singles', ['Great Tusk', 'Gholdengo', 'Kingambit'], ['Garchomp', 'Corviknight', 'Sinistcha']),
    '|switch|p1a: Tusky|Great Tusk|100/100',
    '|switch|p2a: Garchomp|Garchomp, F|100/100',
    '|turn|1',
    '|move|p2a: Garchomp|Stealth Rock|p1a: Tusky',
    '|-sidestart|p1: Luna|move: Stealth Rock',
    '|move|p1a: Tusky|Headlong Rush|p2a: Garchomp',
    '|-damage|p2a: Garchomp|0 fnt',
    '|faint|p2a: Garchomp',
    '|',
    '|upkeep',
    '|switch|p2a: Corviknight|Corviknight, M|100/100',
    '|turn|2',
    '|move|p2a: Corviknight|Brave Bird|p1a: Tusky',
    '|-damage|p1a: Tusky|0 fnt',
    '|-damage|p2a: Corviknight|0 fnt|[from] Recoil',
    '|faint|p1a: Tusky',
    '|faint|p2a: Corviknight',
    '|switch|p1a: Gholdengo|Gholdengo|94/100',
    '|-damage|p1a: Gholdengo|0 fnt|[from] Stealth Rock',
    '|faint|p1a: Gholdengo',
    '|switch|p1a: Kingambit|Kingambit, M|88/100',
    '|switch|p2a: Sinistcha|Sinistcha|100/100',
    '|turn|3',
    '|move|p1a: Kingambit|Kowtow Cleave|p2a: Sinistcha',
    '|-damage|p2a: Sinistcha|0 fnt',
    '|faint|p2a: Sinistcha',
    '|',
    '|win|Luna',
  ].join('\n')

  it('scores survivors, finds the winner and splits direct, passive and recoil credit', () => {
    const g = parseShowdownLog(singles)
    expect(g.result).toBe('p1')
    expect(g.gameType).toBe('singles')
    expect(g.players).toEqual({ p1: 'Luna', p2: 'Kai' })
    expect(g.score).toEqual({ p1: 1, p2: 0 })
    expect(g.turns).toBe(3)
    expect(g.openTeamSheets).toBe(false)
    expect(kill(g, 'Garchomp')).toMatchObject({ killer: 'Great Tusk', cause: 'move', credit: 'direct', causeDetail: 'Headlong Rush', turn: 1 })
    expect(kill(g, 'Great Tusk')).toMatchObject({ killer: 'Corviknight', credit: 'direct' })
    // Brave Bird recoil KO is credited to the Pokemon it hit.
    expect(kill(g, 'Corviknight')).toMatchObject({ killer: 'Great Tusk', cause: 'recoil', credit: 'passive' })
    // Stealth Rock credits the setter even after it fainted.
    expect(kill(g, 'Gholdengo')).toMatchObject({ killer: 'Garchomp', killerSide: 'p2', cause: 'hazard', credit: 'passive', causeDetail: 'Stealth Rock' })
    expect(mon(g, 'p1', 'Great Tusk')).toMatchObject({ directKOs: 1, passiveKOs: 1, fainted: true })
    expect(mon(g, 'p2', 'Garchomp')).toMatchObject({ directKOs: 0, passiveKOs: 1, fainted: true })
    expect(sideKills(g, 'p1')).toBe(3)
    expect(sideKills(g, 'p2')).toBe(2)
  })

  it('applies league rules: recoil as no credit, hazards as direct', () => {
    const g = parseShowdownLog(singles, { rules: { recoil: 'none', hazard: 'direct' } })
    expect(kill(g, 'Corviknight')).toMatchObject({ credit: 'none' })
    expect(kill(g, 'Corviknight')?.killer).toBeUndefined()
    expect(kill(g, 'Gholdengo')).toMatchObject({ credit: 'direct' })
    expect(g.rulesVersion).not.toBe(parseShowdownLog(singles).rulesVersion)
  })

  it('lets a coach cycle a credit and recounts', () => {
    const g = parseShowdownLog(singles)
    const i = g.events.findIndex(e => e.victim === 'Gholdengo')
    const once = cycleCredit(g, i)
    expect(once.events[i]).toMatchObject({ credit: 'none', overridden: true })
    expect(mon(once, 'p2', 'Garchomp').passiveKOs).toBe(0)
    const twice = cycleCredit(once, i)
    expect(twice.events[i].credit).toBe('direct')
    expect(mon(twice, 'p2', 'Garchomp').directKOs).toBe(1)
  })

  it('flags Pokemon missing from the drafted roster and maps the rest', () => {
    const g = parseShowdownLog(singles, {
      rosters: {
        p1: [{ id: 'a', name: 'Great-Tusk' }, { id: 'b', name: 'Gholdengo' }],
        p2: [{ id: 'c', name: 'Garchomp' }, { id: 'd', name: 'Corviknight' }, { id: 'e', name: 'Sinistcha' }],
      },
    })
    expect(mon(g, 'p1', 'Great Tusk').rosterEntryId).toBe('a')
    expect(g.warnings).toEqual([expect.stringContaining('Kingambit is not on Luna')])
  })

  it('maps sides by saved Showdown name, then by roster, else asks', () => {
    const g = parseShowdownLog(singles)
    const homeRoster = [{ id: 'x', name: 'Garchomp' }, { id: 'y', name: 'Corviknight' }]
    const awayRoster = [{ id: 'z', name: 'Great Tusk' }]
    expect(assignSides(g, { showdownName: 'kai', roster: [] }, { roster: [] })).toEqual({ homeSide: 'p2', confident: true })
    expect(assignSides(g, { roster: homeRoster }, { roster: awayRoster })).toEqual({ homeSide: 'p2', confident: true })
    expect(assignSides(g, { roster: [] }, { roster: [] })).toEqual({ homeSide: 'p1', confident: false })
  })
})

describe('parseShowdownLog: Champions Reg M-D doubles', () => {
  const md = '[Gen 9 Champions] VGC 2026 Reg M-D (Bo3)'
  const doubles = (...body: string[]) => [
    ...head(md, 'doubles', ['Froslass', 'Incineroar', 'Sinistcha', 'Garchomp', 'Kingambit', 'Whimsicott'], ['Gholdengo', 'Ogerpon-Hearthflame', 'Torkoal', 'Amoonguss', 'Talonflame', 'Zoroark-Hisui'], 4),
    '|uhtml|bestof|<h2><strong>Game 2</strong> of <a href="/game-bestof3-gen9championsvgc2026regmdbo3-2735037835">a best-of-3</a></h2>',
    'Stockvishy rejected open team sheets.',
    ...body,
  ].join('\n')

  it('handles Megas, nicknames, spread KOs, Tera and Bo3 game numbers without |showteam|', () => {
    const g = parseShowdownLog(doubles(
      '|switch|p1a: Snowy|Froslass, L50, F|100/100',
      '|switch|p1b: Cat|Incineroar, L50, M|100/100',
      '|switch|p2a: Gholdengo|Gholdengo, L50|100/100',
      '|switch|p2b: Ogerpon|Ogerpon-Hearthflame, L50, F|100/100',
      '|turn|1',
      '|detailschange|p1a: Snowy|Froslass-Mega, L50, F',
      '|-mega|p1a: Snowy|Froslass|Froslassite',
      '|detailschange|p2b: Ogerpon|Ogerpon-Hearthflame-Tera, L50, F, tera:Fire',
      '|-terastallize|p2b: Ogerpon|Fire',
      '|move|p1a: Snowy|Blizzard|p2a: Gholdengo|[spread] p2a,p2b',
      '|-damage|p2a: Gholdengo|0 fnt',
      '|-damage|p2b: Ogerpon|0 fnt',
      '|faint|p2a: Gholdengo',
      '|faint|p2b: Ogerpon',
      '|switch|p2a: Torkoal|Torkoal, L50, M|100/100',
      '|switch|p2b: Amoonguss|Amoonguss, L50, F|100/100',
      '|turn|2',
      // Multi-hit: credited once, on the hit that brings HP to 0.
      '|move|p1b: Cat|Double Hit|p2b: Amoonguss',
      '|-damage|p2b: Amoonguss|40/100',
      '|-damage|p2b: Amoonguss|0 fnt',
      '|-hitcount|p2b: Amoonguss|2',
      '|faint|p2b: Amoonguss',
      '|move|p2a: Torkoal|Eruption|p1a: Snowy|[spread] p1a,p1b',
      '|-damage|p1a: Snowy|0 fnt',
      '|-damage|p1b: Cat|0 fnt',
      '|faint|p1b: Cat',
      '|faint|p1a: Snowy',
      '|-message|Luna forfeited.',
      '|win|Kai',
    ))
    expect(g.gameType).toBe('doubles')
    expect(g.bringCount).toBe(4)
    expect(g.teamSize).toEqual({ p1: 4, p2: 4 })
    expect(g.bestOf).toEqual({ game: 2, of: 3 })
    expect(g.openTeamSheets).toBe(false)
    // The Mega and nickname roll up to the drafted species.
    expect(mon(g, 'p1', 'Froslass')).toMatchObject({ nickname: 'Snowy', directKOs: 2, fainted: true })
    expect(g.megasUsed).toEqual([{ side: 'p1', pokemon: 'Froslass', turn: 1 }])
    expect(g.teraUsed).toEqual([{ side: 'p2', pokemon: 'Ogerpon-Hearthflame', type: 'Fire', turn: 1 }])
    expect(mon(g, 'p1', 'Incineroar').directKOs).toBe(1)
    expect(mon(g, 'p2', 'Torkoal').directKOs).toBe(2)
    // Forfeit: Luna's two unrevealed Pokemon count for Kai as passive.
    expect(g.forfeitedBy).toBe('p1')
    expect(g.events.filter(e => e.cause === 'forfeit')).toHaveLength(2)
    expect(g.score).toEqual({ p1: 0, p2: 1 })
    expect(g.result).toBe('p2')
    // Team preview members that never came in stay on the sheet as not brought.
    expect(mon(g, 'p1', 'Whimsicott').brought).toBe(false)
  })

  it('forfeit set to no credit keeps the forfeiter\'s survivors in the score', () => {
    const g = parseShowdownLog(doubles(
      '|switch|p1a: Snowy|Froslass, L50, F|100/100',
      '|switch|p2a: Gholdengo|Gholdengo, L50|100/100',
      '|turn|1',
      '|-message|Luna forfeited.',
      '|win|Kai',
    ), { rules: { forfeit: 'none' } })
    expect(g.events).toHaveLength(0)
    expect(g.score).toEqual({ p1: 4, p2: 4 })
  })

  it('credits Explosion KOs to the user, gives its own faint no credit and treats ally damage as friendly fire', () => {
    const g = parseShowdownLog(doubles(
      '|switch|p1a: Garchomp|Garchomp, L50, M|100/100',
      '|switch|p1b: Kingambit|Kingambit, L50, M|10/100',
      '|switch|p2a: Talonflame|Talonflame, L50, M|100/100',
      '|switch|p2b: Torkoal|Torkoal, L50, M|100/100',
      '|turn|1',
      '|move|p2b: Torkoal|Explosion|p1a: Garchomp|[spread] p1a,p1b,p2a',
      '|-damage|p1a: Garchomp|0 fnt',
      '|-damage|p1b: Kingambit|0 fnt',
      '|-damage|p2a: Talonflame|0 fnt',
      // Simultaneous faints in a mixed order: attribution is by cause.
      '|faint|p2b: Torkoal',
      '|faint|p1b: Kingambit',
      '|faint|p2a: Talonflame',
      '|faint|p1a: Garchomp',
      '|win|Luna',
    ))
    expect(kill(g, 'Torkoal')).toMatchObject({ cause: 'explosion_self', credit: 'none' })
    expect(kill(g, 'Garchomp')).toMatchObject({ killer: 'Torkoal', credit: 'direct' })
    expect(kill(g, 'Kingambit')).toMatchObject({ killer: 'Torkoal', credit: 'direct' })
    expect(kill(g, 'Talonflame')).toMatchObject({ cause: 'friendly_fire', credit: 'none' })
    expect(mon(g, 'p2', 'Torkoal').directKOs).toBe(2)
  })

  it('moves everything done under Illusion onto the revealed Zoroark', () => {
    const g = parseShowdownLog(doubles(
      '|switch|p1a: Garchomp|Garchomp, L50, M|100/100',
      '|switch|p1b: Kingambit|Kingambit, L50, M|100/100',
      // Zoroark-Hisui enters disguised as Amoonguss.
      '|switch|p2a: Amoonguss|Amoonguss, L50, F|100/100',
      '|switch|p2b: Talonflame|Talonflame, L50, M|100/100',
      '|turn|1',
      '|move|p2a: Amoonguss|Shadow Ball|p1b: Kingambit',
      '|-damage|p1b: Kingambit|0 fnt',
      '|faint|p1b: Kingambit',
      '|turn|2',
      '|move|p1a: Garchomp|Stone Edge|p2a: Amoonguss',
      '|replace|p2a: King of Nothing|Zoroark-Hisui, L50, M, shiny',
      '|-end|p2a: King of Nothing|Illusion',
      '|-damage|p2a: King of Nothing|0 fnt',
      '|faint|p2a: King of Nothing',
      '|win|Luna',
    ))
    expect(kill(g, 'Kingambit')).toMatchObject({ killer: 'Zoroark-Hisui', credit: 'direct' })
    expect(kill(g, 'Zoroark-Hisui')).toMatchObject({ killer: 'Garchomp', victimSide: 'p2' })
    expect(mon(g, 'p2', 'Zoroark-Hisui')).toMatchObject({ nickname: 'King of Nothing', directKOs: 1, fainted: true, brought: true })
    expect(mon(g, 'p2', 'Amoonguss')).toMatchObject({ brought: false, fainted: false, directKOs: 0 })
  })

  it('undoes a KO when Revival Blessing brings the Pokemon back, and counts a second faint', () => {
    const g = parseShowdownLog(doubles(
      '|switch|p1a: Garchomp|Garchomp, L50, M|100/100',
      '|switch|p2a: Gholdengo|Gholdengo, L50|100/100',
      '|switch|p2b: Talonflame|Talonflame, L50, M|100/100',
      '|turn|1',
      '|move|p1a: Garchomp|Earthquake|p2a: Gholdengo|[spread] p2a',
      '|-damage|p2a: Gholdengo|0 fnt',
      '|faint|p2a: Gholdengo',
      '|switch|p2a: Torkoal|Torkoal, L50, M|100/100',
      '|turn|2',
      '|move|p2b: Talonflame|Revival Blessing|p2b: Talonflame',
      '|-heal|p2: Gholdengo|50/100|[from] move: Revival Blessing',
      '|turn|3',
      '|win|Kai',
    ))
    expect(g.events[0]).toMatchObject({ victim: 'Gholdengo', undoneByRevival: true })
    expect(mon(g, 'p2', 'Gholdengo')).toMatchObject({ fainted: false, revived: true })
    expect(mon(g, 'p1', 'Garchomp').directKOs).toBe(0)
    expect(g.score.p2).toBe(4)

    const again = parseShowdownLog(doubles(
      '|switch|p1a: Garchomp|Garchomp, L50, M|100/100',
      '|switch|p2a: Gholdengo|Gholdengo, L50|100/100',
      '|turn|1',
      '|move|p1a: Garchomp|Earthquake|p2a: Gholdengo',
      '|-damage|p2a: Gholdengo|0 fnt',
      '|faint|p2a: Gholdengo',
      '|-heal|p2: Gholdengo|50/100|[from] move: Revival Blessing',
      '|switch|p2a: Gholdengo|Gholdengo, L50|50/100',
      '|turn|2',
      '|move|p1a: Garchomp|Earthquake|p2a: Gholdengo',
      '|-damage|p2a: Gholdengo|0 fnt',
      '|faint|p2a: Gholdengo',
      '|win|Luna',
    ))
    expect(mon(again, 'p2', 'Gholdengo')).toMatchObject({ fainted: true, revived: true })
    expect(mon(again, 'p1', 'Garchomp').directKOs).toBe(1)
    expect(again.score.p2).toBe(3)
  })
})

describe('parseShowdownLog: passive causes', () => {
  const base = (...body: string[]) => [
    ...head('[Gen 9] OU', 'singles', ['Tyranitar', 'Skeledirge', 'Ferrothorn', 'Glimmora'], ['Iron Valiant', 'Dragapult', 'Garchomp', 'Gengar']),
    ...body,
  ].join('\n')

  it('credits sand chip to the weather setter, burn to the inflictor and Toxic Spikes poison to the setter', () => {
    const g = parseShowdownLog(base(
      '|switch|p1a: Tyranitar|Tyranitar, M|100/100',
      '|-weather|Sandstorm|[from] ability: Sand Stream|[of] p1a: Tyranitar',
      '|switch|p2a: Iron Valiant|Iron Valiant|4/100',
      '|turn|1',
      '|-weather|Sandstorm|[upkeep]',
      '|-damage|p2a: Iron Valiant|0 fnt|[from] Sandstorm',
      '|faint|p2a: Iron Valiant',
      '|switch|p1a: Skeledirge|Skeledirge, F|100/100|[from] U-turn',
      '|switch|p2a: Dragapult|Dragapult, M|100/100',
      '|turn|2',
      '|move|p1a: Skeledirge|Will-O-Wisp|p2a: Dragapult',
      '|-status|p2a: Dragapult|brn',
      '|move|p1a: Skeledirge|Torch Song|p2a: Dragapult',
      '|-damage|p2a: Dragapult|5/100',
      '|-damage|p2a: Dragapult|0 fnt|[from] brn',
      '|faint|p2a: Dragapult',
      '|move|p1a: Skeledirge|Toxic Spikes|p2a: Garchomp',
      '|-sidestart|p2: Kai|move: Toxic Spikes',
      '|switch|p2a: Garchomp|Garchomp, F|9/100',
      '|-status|p2a: Garchomp|psn',
      '|turn|3',
      '|-damage|p2a: Garchomp|0 fnt|[from] psn',
      '|faint|p2a: Garchomp',
      '|win|Luna',
    ))
    expect(kill(g, 'Iron Valiant')).toMatchObject({ killer: 'Tyranitar', cause: 'weather', credit: 'passive' })
    expect(kill(g, 'Dragapult')).toMatchObject({ killer: 'Skeledirge', cause: 'status', credit: 'passive', causeDetail: 'Burn' })
    expect(kill(g, 'Garchomp')).toMatchObject({ killer: 'Skeledirge', cause: 'status', credit: 'passive' })
  })

  it('treats crash damage as recoil, Life Orb as a self-KO and Rocky Helmet / Rough Skin as the holder\'s passive KO', () => {
    const g = parseShowdownLog(base(
      '|switch|p1a: Ferrothorn|Ferrothorn, M|100/100',
      '|switch|p2a: Iron Valiant|Iron Valiant|10/100',
      '|turn|1',
      '|move|p2a: Iron Valiant|Supercell Slam|p1a: Ferrothorn|[miss]',
      '|-miss|p2a: Iron Valiant|p1a: Ferrothorn',
      '|-damage|p2a: Iron Valiant|0 fnt|[from] supercellslam',
      '|faint|p2a: Iron Valiant',
      '|switch|p2a: Dragapult|Dragapult, M|5/100',
      '|turn|2',
      '|move|p2a: Dragapult|Phantom Force|p1a: Ferrothorn',
      '|-damage|p1a: Ferrothorn|60/100',
      '|-damage|p2a: Dragapult|0 fnt|[from] item: Rocky Helmet|[of] p1a: Ferrothorn',
      '|faint|p2a: Dragapult',
      '|switch|p2a: Gengar|Gengar, M|8/100',
      '|turn|3',
      '|move|p2a: Gengar|Shadow Ball|p1a: Ferrothorn',
      '|-damage|p1a: Ferrothorn|0 fnt',
      '|faint|p1a: Ferrothorn',
      '|-damage|p2a: Gengar|0 fnt|[from] item: Life Orb',
      '|faint|p2a: Gengar',
      '|switch|p1a: Glimmora|Glimmora, F|100/100',
      '|switch|p2a: Garchomp|Garchomp, F|100/100',
      '|turn|4',
      '|move|p1a: Glimmora|Mortal Spin|p2a: Garchomp',
      '|-damage|p2a: Garchomp|50/100',
      '|move|p2a: Garchomp|Earthquake|p1a: Glimmora',
      '|-damage|p1a: Glimmora|0 fnt',
      '|faint|p1a: Glimmora',
      '|win|Kai',
    ))
    expect(kill(g, 'Iron Valiant')).toMatchObject({ killer: 'Ferrothorn', cause: 'recoil', credit: 'passive', causeDetail: 'supercellslam' })
    expect(kill(g, 'Dragapult')).toMatchObject({ killer: 'Ferrothorn', cause: 'rocky_helmet', credit: 'passive' })
    expect(kill(g, 'Gengar')).toMatchObject({ cause: 'life_orb', credit: 'none' })
    expect(kill(g, 'Gengar')?.killer).toBeUndefined()
    expect(mon(g, 'p1', 'Ferrothorn').passiveKOs).toBe(2)
  })

  it('credits Perish Song to its user and Destiny Bond to the Pokemon that used it', () => {
    const g = parseShowdownLog(base(
      '|switch|p1a: Tyranitar|Tyranitar, M|100/100',
      '|switch|p2a: Gengar|Gengar, M|100/100',
      '|turn|1',
      '|move|p2a: Gengar|Perish Song|p2a: Gengar',
      '|-fieldactivate|move: Perish Song',
      '|-start|p1a: Tyranitar|perish3|[silent]',
      '|-start|p2a: Gengar|perish3|[silent]',
      '|turn|2',
      '|-start|p1a: Tyranitar|perish2',
      '|-start|p2a: Gengar|perish2',
      '|turn|3',
      '|-start|p1a: Tyranitar|perish1',
      '|-start|p2a: Gengar|perish1',
      '|turn|4',
      '|-start|p1a: Tyranitar|perish0',
      '|-start|p2a: Gengar|perish0',
      '|faint|p1a: Tyranitar',
      '|faint|p2a: Gengar',
      '|switch|p1a: Skeledirge|Skeledirge, F|100/100',
      '|switch|p2a: Dragapult|Dragapult, M|100/100',
      '|turn|5',
      '|-singlemove|p2a: Dragapult|Destiny Bond',
      '|move|p1a: Skeledirge|Shadow Ball|p2a: Dragapult',
      '|-damage|p2a: Dragapult|0 fnt',
      '|-activate|p2a: Dragapult|move: Destiny Bond',
      '|faint|p1a: Skeledirge',
      '|faint|p2a: Dragapult',
      '|win|Luna',
    ))
    expect(kill(g, 'Tyranitar')).toMatchObject({ killer: 'Gengar', cause: 'perish_song', credit: 'passive' })
    // The Perish Song user's own faint is its side's doing: no credit.
    expect(kill(g, 'Gengar')).toMatchObject({ cause: 'perish_song', credit: 'none' })
    expect(kill(g, 'Skeledirge')).toMatchObject({ killer: 'Dragapult', cause: 'destiny_bond', credit: 'passive' })
    expect(kill(g, 'Dragapult')).toMatchObject({ killer: 'Skeledirge', credit: 'direct' })
  })

  it('records a tie and still counts KOs', () => {
    const g = parseShowdownLog(base(
      '|switch|p1a: Tyranitar|Tyranitar, M|1/100',
      '|switch|p2a: Gengar|Gengar, M|1/100',
      '|turn|1',
      '|move|p1a: Tyranitar|Crunch|p2a: Gengar',
      '|-damage|p2a: Gengar|0 fnt',
      '|faint|p2a: Gengar',
      '|tie',
    ))
    expect(g.result).toBe('tie')
    expect(sideKills(g, 'p1')).toBe(1)
    expect(g.warnings).toEqual([])
  })

  it('warns about an unfinished replay and a random battle', () => {
    const g = parseShowdownLog([...head('[Gen 9] Random Battle', 'singles', [], []), '|switch|p1a: Pikachu|Pikachu, L88|100/100', '|turn|1'].join('\n'))
    expect(g.warnings).toEqual([expect.stringContaining('no winner'), expect.stringContaining('random battle')])
  })
})

describe('revealed sets', () => {
  const play = (p1: string[], p2: string[], lines: string[]) =>
    parseShowdownLog([...head('[Gen 9] VGC', 'doubles', p1, p2), ...lines].join('\n'))

  it('reads moves once each, item, ability, Tera and leads through a nickname', () => {
    const g = play(['Garchomp', 'Incineroar'], ['Rillaboom', 'Flutter Mane'], [
      '|switch|p1a: Chompy|Garchomp, L50, M|100/100',
      '|switch|p1b: Kitty|Incineroar, L50, M|100/100',
      '|switch|p2a: Rillaboom|Rillaboom, L50, M|100/100',
      '|switch|p2b: Flutter Mane|Flutter Mane, L50|100/100',
      '|-ability|p1b: Kitty|Intimidate|boost',
      '|-enditem|p2b: Flutter Mane|Booster Energy',
      '|-activate|p2b: Flutter Mane|ability: Protosynthesis|[fromitem]',
      '|turn|1',
      '|-terastallize|p1a: Chompy|Steel',
      '|move|p1a: Chompy|Earthquake|p2a: Rillaboom|[spread] p2a',
      '|-damage|p2a: Rillaboom|50/100',
      '|-damage|p1a: Chompy|90/100|[from] item: Life Orb',
      '|move|p1a: Chompy|Earthquake|p2a: Rillaboom',
      '|move|p1a: Chompy|Protect|p1a: Chompy',
      '|win|Luna',
    ])
    expect(mon(g, 'p1', 'Garchomp').revealed).toEqual({ moves: ['Earthquake', 'Protect'], item: 'Life Orb', tera: 'Steel' })
    expect(mon(g, 'p1', 'Incineroar').revealed).toEqual({ moves: [], ability: 'Intimidate' })
    expect(mon(g, 'p2', 'Flutter Mane').revealed).toEqual({ moves: [], item: 'Booster Energy', ability: 'Protosynthesis' })
    expect(mon(g, 'p2', 'Rillaboom').revealed).toBeUndefined()
    expect(g.leads).toEqual({ p1: ['p1:Chompy', 'p1:Kitty'], p2: ['p2:Rillaboom', 'p2:Flutter Mane'] })
  })

  it('keeps one set through a Mega Evolution, with the stone as item and the Mega ability', () => {
    const g = play(['Charizard'], ['Rillaboom'], [
      '|switch|p1a: Zard|Charizard, L50, M|100/100',
      '|switch|p2a: Rillaboom|Rillaboom, L50, M|100/100',
      '|turn|1',
      '|detailschange|p1a: Zard|Charizard-Mega-Y, L50, M',
      '|-mega|p1a: Zard|Charizard|Charizardite Y',
      '|-weather|SunnyDay|[from] ability: Drought|[of] p1a: Zard',
      '|move|p1a: Zard|Heat Wave|p2a: Rillaboom',
      '|win|Luna',
    ])
    const zards = g.teams.p1.filter(p => p.species.startsWith('Charizard'))
    expect(zards).toHaveLength(1)
    expect(zards[0].revealed).toEqual({ moves: ['Heat Wave'], item: 'Charizardite Y', ability: 'Drought' })
  })

  const megaGame = (...after: string[]) => play(['Charizard'], ['Rillaboom'], [
    '|switch|p1a: Zard|Charizard, L50, M|100/100',
    '|switch|p2a: Rillaboom|Rillaboom, L50, M|100/100',
    '|-ability|p1a: Zard|Blaze',
    '|turn|1',
    '|detailschange|p1a: Zard|Charizard-Mega-Y, L50, M',
    '|-mega|p1a: Zard|Charizard|Charizardite Y',
    ...after,
    '|win|Luna',
  ]).teams.p1.find(p => p.species.startsWith('Charizard'))!.revealed

  it('leaves a Mega\'s ability unknown when only the base ability was shown', () => {
    expect(megaGame()).toEqual({ moves: [], item: 'Charizardite Y' })
    expect(megaGame('|-weather|SunnyDay|[from] ability: Drought|[of] p1a: Zard')).toEqual({ moves: [], item: 'Charizardite Y', ability: 'Drought' })
  })

  describe('an ability lost on the field comes back when the Pokemon switches in again', () => {
    const reveal = '|-activate|p1a: Zard|ability: Solar Power'
    const start = [
      '|switch|p1a: Zard|Charizard, L50, M|100/100',
      '|switch|p2a: Rillaboom|Rillaboom, L50, M|100/100',
      '|turn|1',
    ]
    const back = (cmd: string) => ['|switch|p1a: Garchomp|Garchomp, L50, M|100/100', `|${cmd}|p1a: Zard|Charizard, L50, M|100/100`]
    const ability = (...lines: string[]) => mon(play(['Charizard', 'Garchomp'], ['Rillaboom'], [...start, ...lines, '|win|Luna']), 'p1', 'Charizard').revealed?.ability

    it.each([
      ['Role Play', '|-ability|p1a: Zard|Grassy Surge|[from] move: Role Play|[of] p2a: Rillaboom'],
      ['Skill Swap', '|-activate|p1a: Zard|move: Skill Swap|Grassy Surge|Solar Power|[of] p2a: Rillaboom'],
      ['Gastro Acid', '|-endability|p1a: Zard'],
      ['Mummy', '|-activate|p2a: Rillaboom|ability: Mummy|Solar Power|[of] p1a: Zard'],
    ])('%s', (_, loss) => {
      expect(ability(loss, reveal)).toBeUndefined() // still on the field: not its own ability
      expect(ability(loss, ...back('switch'), reveal)).toBe('Solar Power')
      expect(ability(loss, ...back('drag'), reveal)).toBe('Solar Power')
    })

    it('stays lost when another Pokemon switches in, and for the item', () => {
      const partner = '|switch|p1b: Garchomp|Garchomp, L50, M|100/100'
      expect(ability('|-endability|p1a: Zard', partner, reveal)).toBeUndefined()
      const g = play(['Charizard', 'Garchomp'], ['Rillaboom'], [
        ...start, '|-item|p1a: Zard|Leftovers|[from] move: Thief|[of] p2a: Rillaboom', ...back('switch'),
        '|-heal|p1a: Zard|100/100|[from] item: Leftovers', '|win|Luna',
      ])
      expect(mon(g, 'p1', 'Charizard').revealed?.item).toBeUndefined()
    })

    it('records the Mega ability of a Mega that returns', () => {
      const g = play(['Charizard', 'Garchomp'], ['Rillaboom'], [
        ...start,
        '|detailschange|p1a: Zard|Charizard-Mega-Y, L50, M',
        '|-mega|p1a: Zard|Charizard|Charizardite Y',
        '|-endability|p1a: Zard',
        '|switch|p1a: Garchomp|Garchomp, L50, M|100/100',
        '|switch|p1a: Zard|Charizard-Mega-Y, L50, M|100/100',
        '|-weather|SunnyDay|[from] ability: Drought|[of] p1a: Zard',
        '|win|Luna',
      ])
      expect(g.teams.p1.find(p => p.species.startsWith('Charizard'))!.revealed?.ability).toBe('Drought')
    })

    it('follows the real Pokemon through an Illusion', () => {
      // Zoroark comes back disguised as Garchomp: its own marker clears once the Illusion ends, Garchomp's does not matter.
      const g = play(['Zoroark', 'Garchomp'], ['Rillaboom'], [
        '|switch|p1a: Zoroark|Zoroark, L50, M|100/100',
        '|switch|p2a: Rillaboom|Rillaboom, L50, M|100/100',
        '|turn|1',
        '|-endability|p1a: Zoroark',
        '|switch|p1a: Garchomp|Garchomp, L50, M|100/100',
        '|replace|p1a: Zoroark|Zoroark, L50, M',
        '|-activate|p1a: Zoroark|ability: Illusion',
        '|win|Luna',
      ])
      expect(mon(g, 'p1', 'Zoroark').revealed?.ability).toBe('Illusion')
    })
  })

  it('takes no evidence from chat or other non-battle lines, and KO credit is unchanged', () => {
    const lines = (noise: string[]) => [
      '|switch|p1a: Garchomp|Garchomp, L50, M|100/100',
      '|switch|p2a: Rillaboom|Rillaboom, L50, M|100/100',
      '|turn|1',
      ...noise,
      '|move|p1a: Garchomp|Earthquake|p2a: Rillaboom',
      '|-damage|p2a: Rillaboom|0 fnt',
      '|faint|p2a: Rillaboom',
      '|win|Luna',
    ]
    const fake = '[from] ability: Sand Veil|[of] p1a: Garchomp'
    const fakeItem = 'p1a: Garchomp|x|[from] item: Leftovers'
    const noise = ['c|☆Kai', 'c:|1798450000|☆Kai', 'chat|☆Kai', 'j|☆Kai', 'J|☆Kai', 'l|☆Kai', 'L|☆Kai', 'n|☆Kai', 'raw', 'html', 'uhtml|x', 'uhtmlchange|x', 'inactive', 'inactiveoff', 'error', 'bigerror', 'message', '-message', '-hint', '', 'debug']
      .flatMap(cmd => [`|${cmd}|${fake}`, `|${cmd.split('|')[0]}|${fakeItem}`])
    const clean = play(['Garchomp'], ['Rillaboom'], lines([]))
    const noisy = play(['Garchomp'], ['Rillaboom'], lines(noise))
    expect(mon(noisy, 'p1', 'Garchomp').revealed).toEqual({ moves: ['Earthquake'] })
    expect(noisy).toEqual(clean)
    expect(kill(noisy, 'Rillaboom')).toMatchObject({ killer: 'Garchomp', credit: 'direct' })
  })

  it('gives moves used under Illusion to the real Pokemon', () => {
    const g = play(['Incineroar', 'Zoroark'], ['Rillaboom'], [
      '|switch|p1a: Incineroar|Incineroar, L50, M|100/100',
      '|switch|p2a: Rillaboom|Rillaboom, L50, M|100/100',
      '|turn|1',
      '|move|p1a: Incineroar|Night Daze|p2a: Rillaboom',
      '|replace|p1a: Zoroark|Zoroark, L50, M',
      '|-end|p1a: Zoroark|Illusion',
      '|win|Luna',
    ])
    expect(mon(g, 'p1', 'Zoroark').revealed?.moves).toEqual(['Night Daze'])
    expect(mon(g, 'p1', 'Incineroar').revealed).toBeUndefined()
  })

  it('credits items to who brought them: Trick, Knock Off, Rocky Helmet', () => {
    const g = play(['Gholdengo', 'Amoonguss'], ['Incineroar', 'Urshifu'], [
      '|switch|p1a: Gholdengo|Gholdengo, L50|100/100',
      '|switch|p1b: Amoonguss|Amoonguss, L50, M|100/100',
      '|switch|p2a: Incineroar|Incineroar, L50, M|100/100',
      '|switch|p2b: Urshifu|Urshifu, L50, M|100/100',
      '|turn|1',
      '|move|p1a: Gholdengo|Trick|p2a: Incineroar',
      '|-activate|p1a: Gholdengo|move: Trick|[of] p2a: Incineroar',
      '|-item|p2a: Incineroar|Choice Specs|[from] move: Trick',
      '|-item|p1a: Gholdengo|Sitrus Berry|[from] move: Trick',
      '|-enditem|p1a: Gholdengo|Sitrus Berry|[eat]',
      '|move|p2b: Urshifu|U-turn|p1b: Amoonguss',
      '|-damage|p2b: Urshifu|80/100|[from] item: Rocky Helmet|[of] p1b: Amoonguss',
      '|move|p1b: Amoonguss|Knock Off|p2b: Urshifu',
      '|-enditem|p2b: Urshifu|Focus Sash|[from] move: Knock Off|[of] p1b: Amoonguss',
      '|win|Luna',
    ])
    expect(mon(g, 'p1', 'Gholdengo').revealed?.item).toBe('Choice Specs')
    expect(mon(g, 'p2', 'Incineroar').revealed?.item).toBe('Sitrus Berry')
    expect(mon(g, 'p1', 'Amoonguss').revealed?.item).toBe('Rocky Helmet')
    expect(mon(g, 'p2', 'Urshifu').revealed?.item).toBe('Focus Sash')
  })

  it('ignores called and copied moves, and gives an absorbing ability to its owner', () => {
    const g = play(['Clefable', 'Ditto'], ['Vaporeon'], [
      '|switch|p1a: Clefable|Clefable, L50, F|100/100',
      '|switch|p1b: Ditto|Ditto, L50|100/100',
      '|switch|p2a: Vaporeon|Vaporeon, L50, M|60/100',
      '|-transform|p1b: Ditto|p2a: Vaporeon|[from] ability: Imposter',
      '|turn|1',
      '|move|p1a: Clefable|Metronome|p1a: Clefable',
      '|move|p1a: Clefable|Surf|p2a: Vaporeon|[from] move: Metronome',
      '|-heal|p2a: Vaporeon|85/100|[from] ability: Water Absorb|[of] p1a: Clefable',
      '|move|p1b: Ditto|Ice Beam|p2a: Vaporeon',
      '|win|Luna',
    ])
    expect(mon(g, 'p1', 'Clefable').revealed).toEqual({ moves: ['Metronome'] })
    expect(mon(g, 'p1', 'Ditto').revealed).toEqual({ moves: [], ability: 'Imposter' })
    expect(mon(g, 'p2', 'Vaporeon').revealed).toEqual({ moves: [], ability: 'Water Absorb' })
  })

  it('does not take Ogerpon\'s Tera form ability as the one it brought', () => {
    const g = play(['Ogerpon-Wellspring'], ['Vaporeon'], [
      '|switch|p1a: Ogerpon|Ogerpon-Wellspring, L50, F|100/100',
      '|switch|p2a: Vaporeon|Vaporeon, L50, M|100/100',
      '|turn|1',
      '|-terastallize|p1a: Ogerpon|Water',
      '|-ability|p1a: Ogerpon|Embody Aspect (Wellspring)|boost',
      '|win|Luna',
    ])
    expect(mon(g, 'p1', 'Ogerpon-Wellspring').revealed).toEqual({ moves: [], tera: 'Water' })
  })
})

describe('shownReplayUrl', () => {
  it('keeps Showdown replays and drops every other link a coach could save', () => {
    expect(shownReplayUrl('https://replay.pokemonshowdown.com/gen9vgc2026regi-123')).toBe('https://replay.pokemonshowdown.com/gen9vgc2026regi-123')
    expect(shownReplayUrl('https://league.psim.us/gen9ou-5')).toBe('https://league.psim.us/gen9ou-5')
    for (const bad of ['https://evil.example/gen9ou-5', 'https://psim.us.evil.example/gen9ou-5', 'https://a@b.psim.us/gen9ou-5', 'javascript:alert(1)', '', null, 5]) expect(shownReplayUrl(bad)).toBeUndefined()
  })
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPokemonNameIndex, type PokemonFormEntry } from '@/lib/pokemon-aliases'
import type { PokemonIndexEntry } from '@/lib/pokemon-api'
import { detectLayout, layoutFor, parseTable, type SheetLayout } from '@/lib/sheets-import/layout'
import {
  buildPoolPreview, buildRosterPreview, matchCoachesToTeams, poolFromPreview, rostersFromPreview, suggestPokemon,
} from '@/lib/sheets-import/preview'

const dataDir = join(process.cwd(), 'public', 'data')
const readJson = (file: string) => JSON.parse(readFileSync(join(dataDir, file), 'utf8'))
const manifest = readJson('format-manifest.json') as { pokemonIndexHash: string; pokemonFormsHash: string }
const index = buildPokemonNameIndex(
  Object.values(readJson(`pokemon_index_${manifest.pokemonIndexHash}.json`)) as PokemonIndexEntry[],
  readJson(`pokemon_forms_${manifest.pokemonFormsHash}.json`) as PokemonFormEntry[],
)

const csv = (lines: string[]) => lines.join('\n')
const byRaw = <T extends { raw: string }>(rows: T[], raw: string) => rows.find(r => r.raw === raw)!

describe('parseTable', () => {
  it('reads the same sheet from CSV, TSV (pasted cells) and semicolon text with sheet row numbers', () => {
    const rows = [['Pokemon', 'Points'], ['Garchomp', '18'], ['', ''], ['Mr. Mime', '5']]
    const expected = [
      { cells: ['Pokemon', 'Points'], line: 1 },
      { cells: ['Garchomp', '18'], line: 2 },
      { cells: ['Mr. Mime', '5'], line: 4 },
    ]
    for (const sep of [',', '\t', ';']) {
      expect(parseTable(rows.map(r => r.join(sep)).join('\r\n'))).toEqual(expected)
    }
  })
})

describe('pool layouts', () => {
  it('finds a row table under title rows and reads points, Tera Banned and Banned flags', () => {
    const table = parseTable(csv([
      'Season 5 Draft Pool,,,',
      'Pokémon,Pts,Banned,Tera Banned',
      'Garchomp,18,,',
      'Kingambit,19,,x',
      'Koraidon,30,TRUE,',
    ]))
    const layout = detectLayout(table, 'pool')
    expect(layout).toEqual({ kind: 'pool-rows', headerLine: 2, nameCol: 0, costCol: 1, costKind: 'points', bannedCol: 2, teraBannedCol: 3 })
    const preview = buildPoolPreview(table, layout!, index)
    expect(byRaw(preview.rows, 'Kingambit')).toMatchObject({ status: 'ok', points: 19, teraBanned: true })
    expect(byRaw(preview.rows, 'Koraidon').status).toBe('banned')
    const pool = poolFromPreview(preview)!
    expect(pool.pricing).toEqual({ garchomp: 18, kingambit: 19 })
    expect(pool.banned).toEqual(['Koraidon'])
    expect(pool.teraBanned).toEqual(['Kingambit'])
    expect(pool.stats).toEqual({ totalPokemon: 2, minCost: 18, maxCost: 19, avgCost: 19 })
  })

  it('unpivots a "30 Points" draft board, with Banned and Tera Banned lists', () => {
    const table = parseTable(csv([
      'Banned,Tera Banned,30 Points,29 Points,28 Points',
      'Koraidon,Flutter Mane,Flutter Mane,Kingambit,Garchomp',
      'Miraidon,,Chien-Pao,Landorus-Therian,Urshifu-Rapid-Strike',
    ]))
    const layout = detectLayout(table, 'pool')
    expect(layout).toEqual({
      kind: 'pool-board',
      headerLine: 1,
      pointColumns: [{ col: 2, points: 30 }, { col: 3, points: 29 }, { col: 4, points: 28 }],
      bannedCol: 0,
      teraBannedCol: 1,
    })
    const pool = poolFromPreview(buildPoolPreview(table, layout!, index))!
    expect(pool.pricing).toEqual({
      fluttermane: 30, chienpao: 30, kingambit: 29, landorustherian: 29, garchomp: 28, urshifurapidstrike: 28,
    })
    expect(pool.banned).toEqual(['Koraidon', 'Miraidon'])
    expect(pool.teraBanned).toEqual(['Flutter-Mane'])
    expect(pool.tiers).toEqual([
      { name: '30 Tier', cost: 30, count: 2 },
      { name: '29 Tier', cost: 29, count: 2 },
      { name: '28 Tier', cost: 28, count: 2 },
    ])
  })

  it('finds board names beside a checkbox column under each header', () => {
    const table = parseTable(csv([
      '30 Points,,20 Points,',
      'FALSE,Garchomp,TRUE,Rotom-Wash',
      'FALSE,Kingambit,FALSE,Gholdengo',
    ]))
    const layout = detectLayout(table, 'pool')
    expect(layout).toMatchObject({ kind: 'pool-board', pointColumns: [{ col: 1, points: 30 }, { col: 3, points: 20 }] })
    expect(poolFromPreview(buildPoolPreview(table, layout!, index))!.pricing).toEqual({ garchomp: 30, kingambit: 30, rotomwash: 20, gholdengo: 20 })
  })

  it('leaves out a board Pokémon that is also in the Banned column, saying which row', () => {
    const table = parseTable(csv(['Banned,30 Points,20 Points', 'Garchomp,Garchomp,Kingambit']))
    const preview = buildPoolPreview(table, detectLayout(table, 'pool')!, index)
    expect(preview.issues).toEqual([{ rowNumber: 2, text: 'Garchomp is also in the Banned column (row 2), so it is left out of the pool.' }])
    expect(poolFromPreview(preview)!.pricing).toEqual({ kingambit: 20 })
  })

  it('takes column overrides: another header row and a tier column instead of points', () => {
    const table = parseTable(csv([
      'Pokemon,Points,Grade',
      'Name,Value,Tier',
      'Garchomp,99,S',
      'Rotom-Wash,99,Tier 3 (12)',
    ]))
    expect(detectLayout(table, 'pool')).toMatchObject({ headerLine: 1, costCol: 1, costKind: 'points' })
    const override: SheetLayout = { ...layoutFor(table, 'pool-rows', 2), costCol: 2, costKind: 'tier' } as SheetLayout
    expect(override).toMatchObject({ kind: 'pool-rows', headerLine: 2, nameCol: 0 })
    const pool = poolFromPreview(buildPoolPreview(table, override, index))!
    expect(pool.pricing).toEqual({ garchomp: 60, rotomwash: 12 })
  })
})

describe('names', () => {
  it('resolves forms, Megas and aliases to the catalogue entry picks use', () => {
    const table = parseTable(csv(['Pokemon,Points', 'Mega Charizard X,25', 'Landorus-Therian,20', 'Urshifu-Rapid-Strike,22', 'Rotom Wash,10']))
    const rows = buildPoolPreview(table, detectLayout(table, 'pool')!, index).rows
    expect(rows.map(r => r.resolved)).toEqual([
      { id: '10034', name: 'Charizard-Mega-X', key: 'charizardmegax' },
      { id: '10021', name: 'Landorus-Therian', key: 'landorustherian' },
      { id: '10191', name: 'Urshifu-Rapid-Strike', key: 'urshifurapidstrike' },
      { id: '10009', name: 'Rotom-Wash', key: 'rotomwash' },
    ])
  })

  it('suggests Garchomp for "Garchmop" and accepts the suggestion as a fix', () => {
    expect(suggestPokemon('Garchmop', index)[0].name).toBe('Garchomp')
    const table = parseTable(csv(['Pokemon,Points', 'Garchmop,18']))
    const layout = detectLayout(table, 'pool')!
    const unknown = buildPoolPreview(table, layout, index).rows[0]
    expect(unknown.status).toBe('unknown')
    expect(unknown.warnings[0]).toMatch(/"Garchmop" is not a Pokémon we know\. Did you mean Garchomp/)
    expect(poolFromPreview(buildPoolPreview(table, layout, index))).toBeNull()
    const fixed = buildPoolPreview(table, layout, index, { [unknown.cell]: unknown.suggestions[0].name })
    expect(fixed.rows[0]).toMatchObject({ status: 'ok', raw: 'Garchmop', resolved: { name: 'Garchomp' } })
    const skipped = buildPoolPreview(table, layout, index, { [unknown.cell]: '' })
    expect(skipped.rows[0].status).toBe('skipped')
  })

  it('flags a duplicate with both row numbers and keeps the first price', () => {
    const table = parseTable(csv(['Pokemon,Points', 'Garchomp,18', 'Kingambit,19', 'garchomp,12']))
    const preview = buildPoolPreview(table, detectLayout(table, 'pool')!, index)
    expect(preview.issues).toEqual([{ rowNumber: 4, text: 'Duplicate Garchomp (already on row 2 at 18 points). Only the first is kept.' }])
    expect(poolFromPreview(preview)!.pricing).toEqual({ garchomp: 18, kingambit: 19 })
  })

  it('reports a points cell that is not a number on its row', () => {
    const table = parseTable(csv(['Pokemon,Points', 'Garchomp,lots']))
    const row = buildPoolPreview(table, detectLayout(table, 'pool')!, index).rows[0]
    expect(row).toMatchObject({ status: 'invalid', rowNumber: 2 })
  })
})

describe('rosters', () => {
  const grid = parseTable(csv([
    'Draft Results,,,,',
    ',Ash,,Misty,',
    'Pick,Pts.,Pokémon,Pts.,Pokémon',
    '1,20,Garchomp,19,Kingambit',
    '2,15,Rotom-Wash,15,Garchomp',
  ]))

  it('reads the per-coach Pts. / Pokémon grid with coach names from the row above', () => {
    expect(detectLayout(grid, 'rosters')).toEqual({
      kind: 'rosters-grid',
      headerLine: 3,
      coaches: [{ name: 'Ash', pokemonCol: 2, pointsCol: 1 }, { name: 'Misty', pokemonCol: 4, pointsCol: 3 }],
    })
  })

  it('flags a Pokémon on two rosters and a budget overrun on the rows where they happen', () => {
    const preview = buildRosterPreview(grid, detectLayout(grid, 'rosters')!, index, { budget: 30 })
    expect(preview.issues).toEqual([
      { rowNumber: 5, text: 'Ash is at 35 of 30 points after Rotom-Wash.' },
      { rowNumber: 5, text: "Garchomp is also on Ash's roster (row 4). A Pokémon can be on one roster only." },
    ])
    expect(rostersFromPreview(preview)).toEqual([
      { coach: 'Ash', pokemon: [{ id: '445', name: 'Garchomp', cost: 20 }, { id: '10009', name: 'Rotom-Wash', cost: 15 }] },
      { coach: 'Misty', pokemon: [{ id: '983', name: 'Kingambit', cost: 19 }] },
    ])
  })

  it('reads coach / Pokémon rows, filling a coach written once down to the rows below', () => {
    const table = parseTable(csv(['Coach\tPokemon', 'Brock\tOnix', '\tGeodude', 'Misty\tStarmie']))
    const layout = detectLayout(table, 'rosters')
    expect(layout).toEqual({ kind: 'rosters-rows', headerLine: 1, coachCol: 0, pokemonCol: 1, pointsCol: null })
    expect(rostersFromPreview(buildRosterPreview(table, layout!, index)).map(r => [r.coach, r.pokemon.map(p => p.name)])).toEqual([
      ['Brock', ['Onix', 'Geodude']],
      ['Misty', ['Starmie']],
    ])
  })

  it('maps sheet coaches to draft teams by team name, abbreviation or coach name, leaving ties unmapped', () => {
    const teams = [
      { id: 't1', name: 'Pewter Rocks', abbreviation: 'PEW', coachDisplayName: 'Brock' },
      { id: 't2', name: 'Cerulean Tide', abbreviation: null, coachDisplayName: 'Misty' },
      { id: 't3', name: 'Twin A', coachDisplayName: 'Sam' },
      { id: 't4', name: 'Twin B', coachDisplayName: 'Sam' },
    ]
    expect(matchCoachesToTeams(['brock', 'Cerulean  Tide', 'pew', 'Sam', 'Gary'], teams)).toEqual({
      brock: 't1', 'Cerulean  Tide': 't2', pew: null, Sam: null, Gary: null,
    })
  })
})

/** Prices the server saves for a built-in draft that has none. */
import { beforeEach, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ensureDraftPrices } from '@/lib/draft-prices'
import { getServerFormatPool } from '@/lib/server-format-pool'
import { applyServerFormePricing } from '@/lib/league-rules/server-formes'
import type { Database } from '@/lib/supabase'

type Row = { draft_id: string; pokemon_id: string; pokemon_name: string; cost: number; is_legal: boolean }
let draft: object | null
let saved: object[]
let picks: { pokemon_id: string }[]
let written: Row[]
let failing: string | null
/** Whether the database has system_save_draft_prices (migration 066), and what it was sent. */
let has066: boolean
let sent: { p_draft_id: string; p_prices: Omit<Row, 'draft_id' | 'is_legal'>[]; p_groups: Record<string, string> | null } | null
let merged: object[]
const db = {
  rpc: async (fn: string, args: object) => {
    if (fn === 'merge_draft_settings') { merged.push(args); return { data: {}, error: null } }
    expect(fn).toBe('system_save_draft_prices')
    if (!has066) return { data: null, error: { code: 'PGRST202', message: 'not found' } }
    if (failing === 'rpc') return { data: null, error: { message: 'down' } }
    sent = args as typeof sent
    return { data: true, error: null }
  },
  from: (table: string) => {
    const answer = async () => ({ data: { drafts: draft, pokemon_tiers: saved, picks }[table], error: failing === table ? { message: 'down' } : null })
    const q: Record<string, unknown> = { maybeSingle: answer, then: (done: (v: unknown) => unknown) => answer().then(done) }
    for (const m of ['select', 'eq', 'limit']) q[m] = () => q
    q.upsert = async (rows: Row[], options: object) => {
      expect(options).toEqual({ onConflict: 'draft_id,pokemon_id', ignoreDuplicates: true })
      written.push(...rows)
      return { error: failing === 'upsert' ? { message: 'down' } : null }
    }
    return q
  },
} as unknown as SupabaseClient<Database>
const built = (settings: object = {}, ruleset: string | null = null) => ({ settings, ruleset, custom_format_id: null })
const row = (name: string) => written.find(r => r.pokemon_name === name)

beforeEach(() => { draft = built({ formatId: 'vgc-reg-md' }); saved = []; picks = []; written = []; failing = null; has066 = false; sent = null; merged = [] })

it.each([['settings.formatId', built({ formatId: 'vgc-reg-md' }, 'regulation-h')], ['the ruleset', built({}, 'vgc-reg-md')]])('saves the price of every Pokemon in the format, read from %s', async (_, d) => {
  draft = d
  expect(await ensureDraftPrices(db, 'D')).toEqual({ ready: true })
  const { entries } = await getServerFormatPool('vgc-reg-md')
  expect(entries.length).toBeGreaterThan(200)
  expect(written).toEqual(entries.map(e => ({ draft_id: 'D', pokemon_id: e.id, pokemon_name: e.name, cost: e.cost, is_legal: true })))
})

it('leaves saved prices and custom pools alone', async () => {
  saved = [{ pokemon_id: '1' }]
  expect(await ensureDraftPrices(db, 'D')).toEqual({ ready: true })
  saved = []
  draft = { ...built({ formatId: 'custom' }), custom_format_id: 'c' }
  expect(await ensureDraftPrices(db, 'D')).toEqual({ ready: true })
  expect(written).toEqual([])
})

it.each([['an unknown format', built({ formatId: 'gone' })], ['no format', built()], ['a deleted custom list', built({ formatId: 'custom' })], ['a deleted draft', null]])('says why when there is no price list: %s', async (_, d) => {
  draft = d
  expect(await ensureDraftPrices(db, 'D')).toEqual({ ready: false, reason: expect.stringMatching(/no price list|deleted/) })
  expect(written).toEqual([])
})

it.each(['drafts', 'pokemon_tiers', 'upsert'])('a failed %s request is an error, not a draft without prices', async what => {
  failing = what
  await expect(ensureDraftPrices(db, 'D')).rejects.toThrow('down')
})

it('prices formes as the commissioner set them and locks the siblings of drafted ones', async () => {
  const pricing = { mode: 'separate' as const, exclusive: true, prices: { 'charizard-mega-x': 21 } }
  const { pool, groups } = await applyServerFormePricing('vgc-reg-md', await getServerFormatPool('vgc-reg-md'), pricing)
  const idOf = (name: string) => pool.entries.find(e => e.name === name)!.id
  draft = built({ formatId: 'vgc-reg-md', formePricing: { ...pricing, groups } })
  picks = [{ pokemon_id: idOf('charizard-mega-y') }]
  await ensureDraftPrices(db, 'D')
  expect(written).toHaveLength(pool.entries.length)
  expect(row('charizard-mega-x')).toMatchObject({ cost: 21, is_legal: false })
  expect(row('charizard')).toMatchObject({ is_legal: false })
  expect(row('charizard-mega-y')).toMatchObject({ is_legal: true })
  expect(row('garchomp')).toMatchObject({ is_legal: true })

  written = []
  draft = built({ formatId: 'vgc-reg-md', formePricing: { ...pricing, exclusive: false, groups: { [idOf('charizard')]: 'charizard', [idOf('charizard-mega-x')]: 'charizard' } } })
  await ensureDraftPrices(db, 'D')
  expect(row('charizard')).toMatchObject({ is_legal: true })
  expect(row('charizard-mega-x')).toMatchObject({ cost: 21, is_legal: true })
  expect(row('charizard-mega-y')).toBeUndefined() // not in the groups stored at creation
})

it('saves through system_save_draft_prices when the database has it, and a failure there is an error', async () => {
  has066 = true
  expect(await ensureDraftPrices(db, 'D')).toEqual({ ready: true })
  const { entries } = await getServerFormatPool('vgc-reg-md')
  expect(sent).toEqual({ p_draft_id: 'D', p_groups: null, p_prices: entries.map(e => ({ pokemon_id: e.id, pokemon_name: e.name, cost: e.cost })) })
  expect(written).toEqual([])
  failing = 'rpc'
  await expect(ensureDraftPrices(db, 'D')).rejects.toThrow('down')
  expect(written).toEqual([])
})

it('prices only what the saved allowlist allows', async () => {
  draft = built({ formatId: 'vgc-reg-md', allowedPokemonIds: ['445', '727', 'made-up'] })
  await ensureDraftPrices(db, 'D')
  expect(written.map(r => r.pokemon_name).sort()).toEqual(['garchomp', 'incineroar'])
  written = []
  draft = built({ formatId: 'vgc-reg-md', allowedPokemonIds: ['445'], formePricing: { mode: 'separate', exclusive: true, prices: {} } })
  await ensureDraftPrices(db, 'D')
  expect(written.map(r => r.pokemon_name)).toEqual(['garchomp']) // no Mega: it is not on the list
  written = []
  draft = built({ formatId: 'vgc-reg-md', allowedPokemonIds: ['made-up'] })
  expect(await ensureDraftPrices(db, 'D')).toEqual({ ready: false, reason: expect.stringContaining('none of the Pokémon') })
  expect(written).toEqual([])
  draft = built({ formatId: 'vgc-reg-md', allowedPokemonIds: [] }) // empty = no list, as in SQL
  await ensureDraftPrices(db, 'D')
  expect(written.length).toBeGreaterThan(200)
})

it('keeps the forme groups it worked out when the draft stored none', async () => {
  const pricing = { mode: 'separate' as const, exclusive: true, prices: {} }
  const { pool, groups } = await applyServerFormePricing('vgc-reg-md', await getServerFormatPool('vgc-reg-md'), pricing)
  const megaY = pool.entries.find(e => e.name === 'charizard-mega-y')!.id
  draft = built({ formatId: 'vgc-reg-md', formePricing: pricing })
  has066 = true
  await ensureDraftPrices(db, 'D')
  expect(sent!.p_groups).toEqual(groups)
  expect(groups[megaY]).toBe('charizard')
  // Without 066: the groups are saved first, then the prices with the siblings locked.
  has066 = false
  picks = [{ pokemon_id: megaY }]
  await ensureDraftPrices(db, 'D')
  expect(merged).toEqual([{ p_draft_id: 'D', p_patch: { formePricing: { groups } }, p_deep: true }])
  expect(row('charizard')).toMatchObject({ is_legal: false })
  expect(row('charizard-mega-y')).toMatchObject({ is_legal: true })
})

/** ?need= on Free Agents: what a recap link asks for, and which Pokemon answer it. */
import { describe, expect, it } from 'vitest'
import { filterByNeeds, freeAgentsHref, needsMet, parseNeeds } from '@/lib/free-agent-needs'
import type { PrepData } from '@/lib/prep/types'

const DATA = { moves: {}, learnsets: { cat: { moves: ['fakeout'] }, both: { moves: ['fakeout'] } } } as unknown as PrepData
const mon = (name: string, types: string[], abilities: string[] = []) => ({ name, types: types.map(t => ({ name: t })), abilities })
const CAT = mon('Cat', ['normal'])
const BOTH = mon('Both', ['steel'])
const WALL = mon('Wall', ['steel'])
const NONE = mon('None', ['grass'])

describe('links', () => {
  it('round-trips a team\'s gaps', () => {
    const href = freeAgentsHref('L 1', [{ kind: 'role', id: 'fakeout', label: 'Fake Out' }, { kind: 'type', type: 'ice', weak: 4, resist: 1 }])
    expect(href).toBe('/league/L%201/free-agents?need=fakeout,resist-ice')
    expect(parseNeeds(new URL(href, 'https://x.test').searchParams.get('need')).map(n => n.label)).toEqual(['Fake Out', 'Resists Ice'])
  })
  it('opens the plain page without gaps', () => expect(freeAgentsHref('L1', [])).toBe('/league/L1/free-agents'))
  it('drops unknown, repeated and hostile values', () => {
    expect(parseNeeds('fakeout, FAKEOUT,resist-cheese,<script>,protect,,')).toHaveLength(1)
    expect(parseNeeds(null)).toEqual([])
  })
})

describe('filter', () => {
  it('keeps Pokemon that fill any need, those that fill more first', () => {
    expect(filterByNeeds([CAT, NONE, WALL, BOTH], parseNeeds('fakeout,resist-ice'), DATA).map(m => m.name)).toEqual(['Both', 'Cat', 'Wall'])
  })
  it('returns everything without needs', () => expect(filterByNeeds([CAT, NONE], [], DATA)).toEqual([CAT, NONE]))
  it('counts a resist only when it is certain', () => {
    const resistGround = parseNeeds('resist-ground')
    expect(needsMet(mon('Sure', ['fire'], ['Levitate']), resistGround, DATA)).toHaveLength(1)
    expect(needsMet(mon('Maybe', ['fire'], ['Levitate', 'Blaze']), resistGround, DATA)).toHaveLength(0)
  })
  it('answers ability roles before movepools load, and move roles only after', () => {
    expect(needsMet(mon('Dog', ['fire'], ['Intimidate']), parseNeeds('intimidate'), null)).toHaveLength(1)
    expect(needsMet(CAT, parseNeeds('fakeout'), null)).toHaveLength(0)
  })
})

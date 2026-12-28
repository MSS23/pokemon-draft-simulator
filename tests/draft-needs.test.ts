import { describe, expect, it } from 'vitest'
import { draftNeeds, type NeedsMon } from '@/lib/team-analysis'
import type { PrepData } from '@/lib/prep/types'

const mon = (name: string, types: string[], speed: number, abilities: string[] = []): NeedsMon => ({ name, types, speed, abilities })
const data = {
  moves: { stealthrock: { name: 'Stealth Rock' }, tailwind: { name: 'Tailwind' }, fakeout: { name: 'Fake Out' } },
  learnsets: { heatran: { moves: ['stealthrock'] }, talonflame: { moves: ['tailwind'] }, incineroar: { moves: ['fakeout'] } },
} as unknown as PrepData
const heatran = mon('Heatran', ['fire', 'steel'], 77)
const incineroar = mon('Incineroar', ['fire', 'dark'], 60, ['Intimidate'])
const rotom = mon('Jolteon', ['electric'], 130)

describe('draftNeeds', () => {
  it('lists a shared weakness from three Pokemon, not two', () => {
    expect(draftNeeds([heatran, incineroar], null, true).weaknesses.map(w => w.type)).not.toContain('ground')
    expect(draftNeeds([heatran, incineroar, rotom], null, true).weaknesses).toContainEqual({ type: 'ground', count: 3 })
  })

  it('does not count a Pokemon whose only ability is immune', () => {
    const levitate = mon('Eelektross', ['electric'], 50, ['Levitate'])
    expect(draftNeeds([heatran, incineroar, levitate], null, true).weaknesses.map(w => w.type)).not.toContain('ground')
  })

  it('names the fastest by base Speed', () => {
    expect(draftNeeds([heatran, rotom, incineroar], null, true).fastest).toEqual({ name: 'Jolteon', speed: 130 })
    expect(draftNeeds([], null, true).fastest).toBeNull()
  })

  it('shows hazards in singles only, Fake Out and redirection in doubles only', () => {
    const ids = (doubles: boolean) => draftNeeds([heatran], data, doubles).roles.map(r => r.id)
    expect(ids(true)).toEqual(['intimidate', 'speed', 'fakeout', 'redirect'])
    expect(ids(false)).toEqual(['hazards', 'removal', 'speed', 'intimidate'])
  })

  it('marks who covers a role and leaves move roles unknown until movepools load', () => {
    const roles = Object.fromEntries(draftNeeds([heatran, incineroar], data, false).roles.map(r => [r.id, r.have]))
    expect(roles).toEqual({ hazards: ['Heatran'], removal: [], speed: [], intimidate: ['Incineroar'] })
    const loading = Object.fromEntries(draftNeeds([incineroar], null, true).roles.map(r => [r.id, r.have]))
    expect(loading).toEqual({ intimidate: ['Incineroar'], speed: null, fakeout: null, redirect: null })
  })
})

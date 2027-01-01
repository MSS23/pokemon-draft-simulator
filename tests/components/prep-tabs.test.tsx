/**
 * Render smoke test for the Matchup Prep tabs on the real prep data
 * (the page itself needs a signed-in league member).
 */
import { useState } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { PrepMovesTab } from '@/components/league/prep/PrepMovesTab'
import { PrepTypesTab } from '@/components/league/prep/PrepTypesTab'
import { PrepSpeedTab } from '@/components/league/prep/PrepSpeedTab'
import { PrepCalcTab } from '@/components/league/prep/PrepCalcTab'
import { readCalc, calcAfterImport, defaultSide } from '@/lib/prep/calc-state'
import { getPrepRules } from '@/lib/prep/format-rules'
import type { PrepData, PrepMon } from '@/lib/prep/types'

vi.mock('@/components/ui/pokemon-sprite', () => ({ PokemonSprite: () => null }))

const dataDir = join(__dirname, '..', '..', 'public', 'data')
const manifest = JSON.parse(readFileSync(join(dataDir, 'format-manifest.json'), 'utf8'))
const prep: PrepData = JSON.parse(readFileSync(join(dataDir, `prep_${manifest.prepDataHash}.json`), 'utf8'))

const mon = (name: string, types: string[], s: number[], abilities: string[], extra: Partial<PrepMon> = {}): PrepMon => ({
  pickId: name, pokemonId: name, name, types, abilities,
  stats: { hp: s[0], atk: s[1], def: s[2], spa: s[3], spd: s[4], spe: s[5] }, ...extra,
})

const mine = [
  mon('sylveon', ['fairy'], [95, 65, 65, 110, 130, 60], ['Cute Charm', 'Pixilate'], {
    set: { name: 'Sylveon', ability: 'Pixilate', nature: 'Modest', evs: { hp: 32, spa: 32, spd: 2 }, ivs: {}, moves: ['Hyper Voice', 'Moonblast', 'Protect', 'Quick Attack'] },
  }),
  mon('garchomp', ['dragon', 'ground'], [108, 130, 95, 80, 85, 102], ['Sand Veil', 'Rough Skin']),
]
const theirs = [
  mon('toxapex', ['poison', 'water'], [50, 63, 152, 53, 142, 35], ['Merciless', 'Limber', 'Regenerator']),
  mon('dondozo', ['water'], [150, 100, 115, 65, 65, 35], ['Unaware', 'Oblivious', 'Water Veil']),
  mon('tatsugiri-curly', ['dragon', 'water'], [68, 50, 60, 120, 95, 82], ['Commander', 'Storm Drain']),
]

describe('Matchup Prep tabs', () => {
  it('Who learns Haze highlights only Toxapex, and a move chip goes to the calc', () => {
    const send = vi.fn()
    render(<PrepMovesTab mons={theirs} data={prep} onSendToCalc={send} />)
    fireEvent.change(screen.getByLabelText('Pick a move or ability'), { target: { value: 'haze' } })
    expect(screen.getByText('1 of 3 can use Haze.')).toBeTruthy()
    // Movepools start closed on phones (jsdom has no md); a search opens every pool on its matches.
    expect(screen.queryByRole('button', { name: 'Wave Crash' })).toBeNull()
    fireEvent.change(screen.getByLabelText('Search moves'), { target: { value: 'wave crash' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Wave Crash' })[0])
    expect(send).toHaveBeenCalledWith('dondozo', 'wavecrash')
  })

  it('type charts render both teams, theirs first', () => {
    render(<PrepTypesTab mine={mine} theirs={theirs} />)
    const headings = screen.getAllByText(/^(Their|Your) weaknesses/).map(h => h.textContent)
    expect(headings[0]).toMatch(/^Their/)
    expect(headings[1]).toMatch(/^Your/)
  })

  it('speed tiers show your set and a Commander row, and Trick Room reverses them', () => {
    render(<PrepSpeedTab mine={mine} theirs={theirs} storageKey={null} />)
    expect(screen.getByText('Commander +2')).toBeTruthy()
    const first = () => within(screen.getAllByRole('listitem')[0]).getByText(/^\d+$/).textContent
    const fastest = Number(first())
    fireEvent.click(screen.getByRole('button', { name: 'Trick Room' }))
    expect(Number(first())).toBeLessThan(fastest)
  })

  it('keeps the matchup and result together above stat editors when switching sides', () => {
    function Calc() {
      const [state, setState] = useState(() => readCalc(null, getPrepRules()))
      return <PrepCalcTab mine={mine} theirs={theirs} data={prep} state={state} setState={setState} />
    }
    render(<Calc />)
    const attacker = screen.getByLabelText('Attacker')
    const defender = screen.getByLabelText('Defender')
    const result = document.querySelector('[data-calc-result]')!
    const initial = result.textContent
    expect(screen.getByLabelText('Move').compareDocumentPosition(result) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(result.compareDocumentPosition(screen.getAllByRole('spinbutton')[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Swap attacker and defender' }))
    expect(attacker).toHaveValue('toxapex')
    expect(defender).toHaveValue('sylveon')
    expect(document.querySelector('[data-calc-result]')!.textContent).not.toEqual(initial)
  })

  it('the calc shows a damage range, KO text and Commander for Dondozo', () => {
    render(<PrepCalcTab mine={mine} theirs={theirs} data={prep} state={readCalc(null, getPrepRules())} setState={() => {}} />)
    expect(screen.getAllByText(/\d+(\.\d)?% – \d+(\.\d)?%/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/(Guaranteed|Possible) (OHKO|\d+HKO)/).length).toBeGreaterThan(0)
    expect(screen.getByText(/Quick sheet: Sylveon into their team/)).toBeTruthy()
  })

  it('the speed ladder shows 12 rows on phones, then "Show all N"', () => {
    const many = Array.from({ length: 8 }, (_, i) => mon(`mon${i}`, ['normal'], [80, 80, 80, 80, 80, 40 + i * 10], ['Run Away']))
    render(<PrepSpeedTab mine={many.slice(0, 4)} theirs={many.slice(4)} storageKey={null} />)
    const ladder = () => within(screen.getByRole('list', { name: 'Speed ladder' })).getAllByRole('listitem')
    expect(ladder().length).toBe(12)
    const total = Number(screen.getByRole('button', { name: /^Show all \d+$/ }).textContent!.match(/\d+/)![0])
    expect(total).toBeGreaterThan(12)
    fireEvent.click(screen.getByRole('button', { name: /^Show all \d+$/ }))
    expect(ladder().length).toBe(total)
    expect(screen.getByRole('button', { name: 'Show fewer' })).toBeTruthy()
  })

  it('speed rows keep full Pokemon and benchmark names (wrap, never truncate)', () => {
    render(<PrepSpeedTab mine={mine} theirs={theirs} storageKey={null} />)
    const ladder = screen.getByRole('list', { name: 'Speed ladder' })
    const names = [...ladder.querySelectorAll<HTMLElement>('[data-mon-name]')]
    const labels = [...ladder.querySelectorAll<HTMLElement>('[data-speed-label]')]
    expect(names.length).toBeGreaterThan(0)
    expect(labels.length).toBe(names.length)
    for (const el of [...names, ...labels]) {
      expect(el.className).not.toMatch(/(^|\s)truncate(\s|$)/)
      expect(el.className).toContain('break-words')
    }
    expect(names.map(n => n.textContent)).toContain('Dondozo')
  })
})

describe('League hub cards', () => {
  // The week card, Season Schedule and sibling fixtures wrap full team names below sm; truncate only from sm.
  it('no name on /league/[id] truncates below sm', () => {
    const src = readFileSync(join(__dirname, '..', '..', 'src', 'app', 'league', '[id]', 'page.tsx'), 'utf8')
    expect(src.match(/(?<![\w:-])truncate(?![\w-])/g)).toBeNull()
    expect((src.match(/break-words sm:truncate/g) ?? []).length).toBeGreaterThanOrEqual(6)
  })
})

it('refreshes imported sets and moves while preserving the opponent on either side', () => {
  const rules = getPrepRules()
  const own = defaultSide(mine[1], 'attacker', rules)
  const opponent = defaultSide(theirs[1], 'defender', rules)
  const ids = mine.map(m => m.pickId)
  const state = calcAfterImport({ attacker: own, defender: opponent, weather: 'none', moveId: 'moonblast', spread: false }, ['sylveon'], ids)
  expect(state).toMatchObject({ weather: 'none', defender: opponent, attacker: undefined, moveId: undefined, spread: undefined })
  const swapped = calcAfterImport({ attacker: opponent, defender: own, weather: 'auto', moveId: 'wavecrash' }, ['sylveon'], ids)
  expect(swapped).toMatchObject({ attacker: opponent, moveId: 'wavecrash', defender: undefined })
  const props = { mine: [...mine].reverse(), theirs, data: prep, setState: vi.fn() }
  const view = render(<PrepCalcTab {...props} state={state} />)
  expect(screen.getByLabelText('Attacker')).toHaveValue('sylveon')
  expect(screen.getByLabelText('Move')).toHaveValue('hypervoice')
  expect(screen.getByLabelText('Defender')).toHaveValue('dondozo')
  view.rerender(<PrepCalcTab {...props} state={swapped} />)
  expect(screen.getByLabelText('Defender')).toHaveValue('sylveon')
  expect(screen.getByLabelText('Move')).toHaveValue('wavecrash')
})

it('refreshes Build fields after reload without discarding independent calculator choices', () => {
  const rules = getPrepRules()
  const original = { ...mine[0], fromBuild: true as const }
  const edited = { ...original, set: { ...original.set!, evs: { hp: 12 }, moves: ['Quick Attack'] } }
  let saved = readCalc({ weather: 'none' }, rules)
  function Calc({ own }: { own: PrepMon }) {
    const [state, setState] = useState(() => readCalc(JSON.parse(JSON.stringify(saved)), rules))
    saved = state
    return <PrepCalcTab mine={[own]} theirs={theirs} data={prep} state={state} setState={setState} />
  }
  const hp = (index = 0) => screen.getAllByLabelText('HP Stat Points')[index]
  const first = render(<Calc own={original} />)
  fireEvent.change(hp(), { target: { value: '7' } })
  fireEvent.change(screen.getByLabelText('Move'), { target: { value: 'moonblast' } })
  expect(hp()).toHaveValue(7)
  expect(screen.getByLabelText('Move')).toHaveValue('moonblast')
  first.unmount()
  const view = render(<Calc own={edited} />)
  expect(hp()).toHaveValue(12)
  expect(screen.getByLabelText('Move')).toHaveValue('quickattack')
  expect(saved.weather).toBe('none')
  fireEvent.change(hp(), { target: { value: '6' } })
  expect(hp()).toHaveValue(6)
  fireEvent.click(screen.getByRole('button', { name: /Swap attacker/ }))
  view.rerender(<Calc own={original} />)
  expect(hp(1)).toHaveValue(32)
})

it('uses the actual Build species and both held items in Damage and the quick sheet', () => {
  const pikachu = mon('pikachu', ['electric'], [35,55,40,50,50,90], ['Static'], {
    fromBuild: true, set: { name: 'Pikachu', item: 'Light Ball', evs: {}, ivs: {}, moves: ['Thunderbolt'] },
  })
  const mew = mon('mew', ['psychic'], [100,100,100,100,100,100], ['Synchronize'], {
    set: { name: 'Mew', evs: {}, ivs: {}, moves: [] },
  })
  function Calc({ item }: { item: string }) {
    const [state, setState] = useState(() => readCalc({ weather: 'none' }, getPrepRules()))
    return <PrepCalcTab mine={[{ ...pikachu, set: { ...pikachu.set!, item } }]} theirs={[mew]}
      data={prep} state={state} setState={setState} />
  }
  const view = render(<Calc item="Light Ball" />)
  const result = () => document.querySelector('[data-calc-result]')!
  expect(result()).toHaveTextContent('60–72 of 175 HP')
  expect(screen.getByRole('table')).toHaveTextContent('34.3–41.1%')
  fireEvent.change(screen.getByLabelText('Attacker held item'), { target: { value: '' } })
  expect(result()).toHaveTextContent('31–37 of 175 HP')
  fireEvent.click(screen.getByRole('button', { name: /Use Build item/ }))
  fireEvent.change(screen.getByLabelText('Defender held item'), { target: { value: 'Assault Vest' } })
  expect(result()).not.toHaveTextContent('60–72 of 175 HP')
  view.rerender(<Calc item="Leftovers" />)
  expect(screen.getByLabelText('Attacker held item')).toHaveValue('Leftovers')
})

it('applies Light Screen to the main result and the opposing team quick sheet, then resets both', () => {
  function Calc() {
    const [state, setState] = useState(() => readCalc(null, getPrepRules()))
    return <PrepCalcTab mine={mine} theirs={theirs} data={prep} state={state} setState={setState} />
  }
  render(<Calc />)
  const result = document.querySelector('[data-calc-result]')!
  const sheet = screen.getByRole('table')
  const base = [result.textContent, sheet.textContent]
  fireEvent.click(screen.getByText('Battle conditions').closest('summary')!)
  fireEvent.click(screen.getByLabelText('Light Screen'))
  expect(result.textContent).not.toEqual(base[0])
  expect(sheet.textContent).not.toEqual(base[1])
  fireEvent.click(screen.getByText('Reset conditions'))
  expect([result.textContent, sheet.textContent]).toEqual(base)
})

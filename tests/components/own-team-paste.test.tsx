import { GameNotebook } from '@/components/prep/GameNotebook'
import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { OwnTeamPaste } from '@/components/prep/OwnTeamPaste'
import { GameSide } from '@/components/prep/GameSide'
import { parsePokePaste } from '@/lib/pokepaste-parser'

const mon = { name: 'sylveon', pickId: 'a', pokemonId: '700', abilities: [], types: [], stats: null }

it('imports once on paste and shows the item and moves in a selected slot', () => {
  const onImport = vi.fn()
  render(<OwnTeamPaste mine={[mon]} onImport={onImport} />)
  fireEvent.paste(screen.getByLabelText('My Showdown team'), { clipboardData: { getData: () => 'Spark (Sylveon) (F) @ Throat Spray\n- Hyper Voice\n- Protect' } })
  expect(onImport).toHaveBeenCalledWith({ a: { item: 'Throat Spray', moves: ['Hyper Voice','Protect'] } })
  render(<GameSide title="You" mons={[mon]} entries={{a:{role:'back',kos:null}}} own={onImport.mock.calls[0][0]} setItem={vi.fn()} onChange={vi.fn()} />)
  expect(screen.getByLabelText('You Backup 1 item')).toHaveValue('Throat Spray')
  expect(screen.getByText('Hyper Voice · Protect')).toBeVisible()
})

it('does not partially replace a team when a species is missing', () => {
  const onImport = vi.fn()
  render(<OwnTeamPaste mine={[mon]} onImport={onImport} />)
  fireEvent.paste(screen.getByLabelText('My Showdown team'), { clipboardData: { getData: () => 'Sylveon @ Throat Spray\n\nArbok @ Black Sludge' } })
  expect(onImport).not.toHaveBeenCalled()
  expect(screen.getByText(/Nothing imported/)).toBeInTheDocument()
})

it('retains imported sets when changing games and lineup positions', () => {
  render(<GameNotebook mine={[mon]} team="Home" opponent="Away" storage="test:team" bestOf={3} theirs={[]} fixtures={[]} />)
  fireEvent.paste(screen.getByLabelText('My Showdown team'), { clipboardData: { getData: () => 'Sylveon @ Throat Spray\n- Hyper Voice' } })
  fireEvent.change(screen.getByLabelText('You · Home Lead 1'), {target:{value:'a'}})
  expect(screen.getByLabelText('You · Home Lead 1 item')).toHaveValue('Throat Spray')
  fireEvent.click(screen.getByRole('button',{name:'Game 2'}))
  fireEvent.change(screen.getByLabelText('You · Home Backup 2'), {target:{value:'a'}})
  expect(screen.getByLabelText('You · Home Backup 2 item')).toHaveValue('Throat Spray')
})

it('shares pasted sets with Build, then follows Build edits without copying sets into notes', () => {
  const storage = 'test:shared'
  const onTeamImport = vi.fn(() => ({
    state: { v: 2 as const, statSystem: 'sp' as const, chosen: ['a'], bring4: [], sets: {} },
    imported: [{ pickId: 'a', name: 'Sylveon' }], skipped: [],
  }))
  const props = { storage, onTeamImport, team: 'Home', opponent: 'Away', bestOf: 3 as const, theirs: [], fixtures: [] }
  const view = render(<GameNotebook {...props} mine={[mon]} />)
  fireEvent.change(screen.getByLabelText('You · Home Lead 1'), {target:{value:'a'}})
  fireEvent.change(screen.getByPlaceholderText(/Speed order/), {target:{value:'Their lead switched'}})
  fireEvent.click(screen.getByText('Paste my team'))
  fireEvent.change(screen.getByLabelText('My Showdown team'), {target:{value:'Sylveon @ Throat Spray\n- Hyper Voice'}})
  expect(onTeamImport).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button',{name:'Import my team'}))
  expect(onTeamImport).toHaveBeenCalledWith([expect.objectContaining({item:'Throat Spray', moves:['Hyper Voice']})])
  const set = {name: 'Sylveon', item:'Leftovers', moves:['Protect'], evs:{}, ivs:{}}
  view.rerender(<GameNotebook {...props} chosen={['a']} mine={[{...mon, set}]} />)
  expect(screen.getByLabelText('You · Home Lead 1 item')).toHaveValue('Leftovers')
  expect(screen.getByDisplayValue('Their lead switched')).toBeVisible()
  expect(screen.getAllByText('Protect').length).toBeGreaterThan(0)
  expect(JSON.parse(localStorage.getItem(storage+':practice')!).own).toBeUndefined()
})

it('keeps linked Build values current even over old manual items without changing notes', () => {
  const onBuildItemChange = vi.fn()
  const props = { onBuildItemChange, storage:'test:linked', team:'Home', opponent:'Away', bestOf:3 as const, theirs:[], fixtures:[] }
  const view = render(<GameNotebook {...props} mine={[mon]} />)
  fireEvent.change(screen.getByLabelText('You · Home Lead 1'), {target:{value:'a'}})
  const input = screen.getByLabelText('You · Home Lead 1 item')
  fireEvent.change(input,{target:{value:'Old item'}})
  const before = localStorage.getItem('test:linked:practice')
  const set = { name:'Sylveon', item:'Throat Spray', moves:['Hyper Voice'], evs:{hp:12,spa:32}, ivs:{} }
  view.rerender(<GameNotebook {...props} mine={[{...mon, fromBuild:true, set}]} />)
  expect(input).toHaveValue('Throat Spray')
  expect(screen.getAllByText('SP · 12 HP / 32 SpA')).toHaveLength(2)
  fireEvent.change(input,{target:{value:'Leftovers'}})
  expect(onBuildItemChange).toHaveBeenCalledWith('a','Leftovers')
  view.rerender(<GameNotebook {...props} mine={[{...mon, fromBuild:true, set:{...set,item:'Leftovers',moves:['Protect'],evs:{spe:4}}}]} />)
  expect(input).toHaveValue('Leftovers')
  expect(screen.getAllByText('SP · 4 Spe')).toHaveLength(2)
  expect(screen.getAllByText('Protect')).toHaveLength(2)
  expect(localStorage.getItem('test:linked:practice')).toBe(before)
  fireEvent.click(screen.getByText('Summary'))
  expect(screen.getByText('Leftovers')).toBeVisible()
})

it('autofills my own team in a closed sheet (CTS) without showing the opponent sets', () => {
  const set = { name: 'Sylveon', item: 'Throat Spray', ability: 'Pixilate', moves: ['Hyper Voice', 'Protect'], evs: { hp: 32, spa: 32 }, ivs: {}, level: 50 }
  const foe = { ...mon, name: 'incineroar', pickId: 'z', set: { name: 'Incineroar', item: 'Secret Sash', moves: ['Hidden Trick'], evs: {}, ivs: {} } }
  render(<GameNotebook mine={[{ ...mon, fromBuild: true, set }, { ...mon, name: 'arbok', pickId: 'b' }]} chosen={['a']}
    onTeamImport={vi.fn()} team="Home" opponent="Away" storage="test:cts" bestOf={3} theirs={[foe]} fixtures={[]} />)
  expect(screen.getByRole('button', { name: 'Closed · CTS' })).toHaveAttribute('aria-pressed', 'true')
  const paste = screen.getByLabelText('My Showdown team') as HTMLTextAreaElement
  expect(paste.value).toBe('Sylveon @ Throat Spray\nAbility: Pixilate\nLevel: 50\nSPs: 32 HP / 32 SpA\n- Hyper Voice\n- Protect')
  expect(paste.value).not.toMatch(/Secret Sash|Hidden Trick|Arbok/)
  expect(screen.queryByRole('button', { name: /Import my team|Replace my team/, hidden: true })).toBeNull()
  expect(parsePokePaste(paste.value)[0]).toMatchObject({ statSystem: 'sp', evs: { hp: 32, spa: 32 }, item: 'Throat Spray' })
})

it('fills from the drafted roster before any sets exist', () => {
  render(<OwnTeamPaste mine={[mon, { ...mon, name: 'charizard-mega-y', pickId: 'c' }]} onImport={vi.fn()} onTeamImport={vi.fn()} />)
  expect(screen.getByLabelText('My Showdown team')).toHaveValue('Sylveon\n\nCharizard-Mega-Y')
})

it('keeps a manual edit when Build changes afterwards', () => {
  const props = { onImport: vi.fn(), onTeamImport: vi.fn() }
  const set = { name: 'Sylveon', item: 'Leftovers', moves: ['Protect'], evs: {}, ivs: {} }
  const view = render(<OwnTeamPaste {...props} mine={[{ ...mon, set }]} />)
  const paste = screen.getByLabelText('My Showdown team')
  expect(paste).toHaveValue('Sylveon @ Leftovers\n- Protect')
  fireEvent.change(paste, { target: { value: 'Sylveon @ Throat Spray\n- Hyper Voice' } })
  view.rerender(<OwnTeamPaste {...props} mine={[{ ...mon, set: { ...set, item: 'Choice Specs' } }]} />)
  expect(paste).toHaveValue('Sylveon @ Throat Spray\n- Hyper Voice')
  expect(screen.getByRole('button', { name: 'Import my team', hidden: true })).toBeInTheDocument()
})

// One part whose code does not arrive must not take its page down.
import { expect, it, vi } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { loadFailed } from '@/components/ui/load-failed'
import { PrepWorkspace } from '@/components/prep/PrepWorkspace'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams('tab=calc&team=t1&opponent=t2'),
}))
const mon = vi.hoisted(() => (name: string) => ({
  name, types: [{ name: 'dragon' }], abilities: ['Pressure'], stats: { hp: 90, attack: 90, defense: 90, specialAttack: 90, specialDefense: 90, speed: 90 },
}))
vi.mock('@/hooks/usePokemon', () => ({ usePokemonIndexById: () => ({ data: new Map([['445', mon('garchomp')], ['727', mon('incineroar')]]) }) }))
vi.mock('@/hooks/usePrepData', () => ({ usePrepData: () => ({ data: { learnsets: {}, moves: {} }, isLoading: false }) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }))
vi.mock('@/components/league/prep/PrepCalcTab', () => ({ PrepCalcTab: () => <p>calculator</p> }))
vi.mock('@/components/prep/CalcHandoff', () => { throw new Error('Loading chunk 812 failed.') })

it('keeps the damage calc when the card above it cannot load', async () => {
  const rosters = [
    { id: 'p1', teamId: 't1', pokemonId: '445', pokemonName: 'Garchomp' },
    { id: 'p2', teamId: 't2', pokemonId: '727', pokemonName: 'Incineroar' },
  ]
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PrepWorkspace teams={[{ id: 't1', name: 'Alpha' }, { id: 't2', name: 'Bravo' }]} storeKey={null} loadPicks={async () => rosters} basePath="/prep" needTeamsText="" />
    </QueryClientProvider>,
  )
  expect(await screen.findByText(/could not load\. Check your connection/, {}, { timeout: 10_000 })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
  expect(await screen.findByText('calculator')).toBeInTheDocument()
}, 20_000)

it('a closed dialog that cannot load shows nothing', () => {
  const Failed = loadFailed(new Error('gone')) as React.ComponentType<{ isOpen?: boolean }>
  const { container, rerender } = render(<Failed isOpen={false} />)
  expect(container).toBeEmptyDOMElement()
  rerender(<Failed isOpen />)
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
})

// Decoration may fail silently: `() => () => null`.
it('gives every part that loads later a fallback', () => {
  const root = join(__dirname, '..', '..', 'src')
  const bare = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter(file => file.endsWith('.tsx'))
    .flatMap(file => [...readFileSync(join(root, file), 'utf8').matchAll(/= dynamic\(\s*\(\) => import\([^)]*\)([\s\S]{0,160})/g)]
      .filter(([, rest]) => !/loadFailed|=> null/.test(rest)).map(() => file))
  expect(bare).toEqual([])
})

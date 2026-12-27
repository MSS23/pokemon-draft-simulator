import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { buildPokemonNameIndex, type PokemonFormEntry } from '@/lib/pokemon-aliases'
import type { PokemonIndexEntry } from '@/lib/pokemon-api'
import { SheetsImporter } from '@/components/sheets-import/SheetsImporter'

const dataDir = join(process.cwd(), 'public', 'data')
const readJson = (file: string) => JSON.parse(readFileSync(join(dataDir, file), 'utf8'))
const manifest = readJson('format-manifest.json') as { pokemonIndexHash: string; pokemonFormsHash: string }
const index = buildPokemonNameIndex(
  Object.values(readJson(`pokemon_index_${manifest.pokemonIndexHash}.json`)) as PokemonIndexEntry[],
  readJson(`pokemon_forms_${manifest.pokemonFormsHash}.json`) as PokemonFormEntry[],
)
vi.mock('@/lib/pokemon-api', () => ({ loadPokemonNameIndex: async () => index }))

describe('SheetsImporter (pool)', () => {
  it('previews pasted board cells, takes a one-tap suggestion and applies the pool once', async () => {
    const onApply = vi.fn()
    render(<SheetsImporter purpose="pool" onApply={onApply} />)
    fireEvent.click(screen.getByRole('button', { name: /Paste cells/ }))
    fireEvent.change(screen.getByLabelText(/Paste cells copied/), {
      target: { value: 'Banned\t30 Points\t20 Points\nKoraidon\tGarchmop\tRotom-Wash' },
    })

    const list = await screen.findByRole('list', { name: 'Import preview' })
    expect(screen.getByText(/Draft board \(a column per point value\), headers on row 1/)).toBeTruthy()
    const apply = screen.getByRole('button', { name: /^Apply/ }) as HTMLButtonElement
    expect(apply.disabled).toBe(true)

    fireEvent.click(within(list).getByRole('button', { name: 'Use Garchomp' }))
    expect((screen.getByRole('button', { name: /^Apply/ }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: /^Apply/ }))

    expect(onApply).toHaveBeenCalledTimes(1)
    expect(onApply.mock.calls[0][0]).toMatchObject({
      pricing: { garchomp: 30, rotomwash: 20 },
      banned: ['Koraidon'],
      stats: { totalPokemon: 2, minCost: 20, maxCost: 30, avgCost: 25 },
    })
  })

  it('says "1 warning", not "1 warnings"', async () => {
    render(<SheetsImporter purpose="pool" onApply={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /Paste cells/ }))
    fireEvent.change(screen.getByLabelText(/Paste cells copied/), { target: { value: '30 Points\t20 Points\nGarchomp\tGarchomp' } })
    await screen.findByRole('list', { name: 'Import preview' })
    expect(screen.getByText('1 warning')).toBeTruthy()
    expect(screen.queryByText('1 warnings')).toBeNull()
  })
})

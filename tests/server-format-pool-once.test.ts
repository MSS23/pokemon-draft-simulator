// @vitest-environment node
import { expect, it, vi } from 'vitest'

const reads = vi.hoisted(() => [] as string[])
const broken = vi.hoisted(() => ({ now: true }))
vi.mock('node:fs/promises', async original => {
  const real = await original<typeof import('node:fs/promises')>()
  const readFile = async (path: string, encoding: 'utf8') => {
    if (broken.now) throw new Error('disk')
    reads.push(path.replace(/.*[\\/]/, '').replace(/_[0-9a-f]{8}\.json$/, ''))
    return real.readFile(path, encoding)
  }
  return { ...real, default: { ...real, readFile }, readFile }
})
import { getServerFormatPool, getServerSpeciesResolver } from '@/lib/server-format-pool'
import { applyServerFormePricing } from '@/lib/league-rules/server-formes'

it('reads each data file once per server instance, and again after a failed read', async () => {
  await expect(getServerFormatPool('vgc-reg-md')).rejects.toThrow('disk')
  broken.now = false
  const pool = await getServerFormatPool('vgc-reg-md')
  await Promise.all([getServerSpeciesResolver(), getServerSpeciesResolver(), getServerFormatPool('vgc-reg-i')])
  for (let i = 0; i < 2; i++) await applyServerFormePricing('vgc-reg-md', pool, { mode: 'separate', prices: {} })
  expect(reads.sort()).toEqual(['format-manifest.json', 'pokemon_forms', 'pokemon_index'])
})

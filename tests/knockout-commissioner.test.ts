import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, fail: false }))
vi.mock('@/lib/supabase', () => ({ supabase: { from: (table: string) => {
  const row = table === 'drafts' ? { host_id: 'host' } : { id: 'L1', draft_id: 'D1', settings: db.settings, league_teams: [] }
  const answer = async () => (db.fail ? { data: null, error: { message: 'offline' } } : { data: row, error: null })
  const q: Record<string, unknown> = { maybeSingle: answer, single: answer }
  q.select = q.eq = () => q
  return q
} } }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))

import { KnockoutService } from '@/lib/knockout-service'

describe('KnockoutService.isCommissioner', () => {
  beforeEach(() => { db.settings = {}; db.fail = false })

  it('is the draft host when the tournament names no commissioner', async () => {
    expect(await KnockoutService.isCommissioner('L1', 'host')).toBe(true)
    expect(await KnockoutService.isCommissioner('L1', 'player')).toBe(false)
  })

  it('is the named commissioner instead of the host', async () => {
    db.settings = { commissionerId: 'deputy' }
    expect(await KnockoutService.isCommissioner('L1', 'deputy')).toBe(true)
    expect(await KnockoutService.isCommissioner('L1', 'host')).toBe(false)
  })

  it('is nobody when the league cannot be read', async () => {
    db.fail = true
    expect(await KnockoutService.isCommissioner('L1', 'host')).toBe(false)
  })
})

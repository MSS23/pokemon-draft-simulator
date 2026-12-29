import { describe, it, expect, vi, beforeEach } from 'vitest'

const state = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, updatedRows: [] as unknown[], update: vi.fn() }))

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: async () => ({ error: null }),
    from: (table: string) => table === 'picks'
      ? { select: () => ({ eq: async () => ({ data: [] }) }) }
      : {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { settings: state.settings, status: 'active', updated_at: 'v1' }, error: null }) }) }),
          update: (row: unknown) => { state.update(row); const b = { eq: () => b, select: async () => ({ data: state.updatedRows, error: null }) }; return b },
        },
  },
}))

import { TeamSheetService, type TeamSheet } from '@/lib/teamsheet-service'

const sheet: TeamSheet = [{ name: 'Incineroar', item: '', ability: 'Intimidate', teraType: '', moves: ['Fake Out', '', '', ''] }]

describe('TeamSheetService.submitTeamSheet', () => {
  beforeEach(() => { state.settings = {}; state.updatedRows = []; state.update.mockClear() })

  it('does not report success when the RPC wrote nothing', async () => {
    await expect(TeamSheetService.submitTeamSheet('d1', 't1', sheet)).rejects.toThrow(/not saved/)
  })

  it('falls back to the host write, which creates teamSheets', async () => {
    state.updatedRows = [{ id: 'd1' }]
    await TeamSheetService.submitTeamSheet('d1', 't1', sheet)
    expect(state.update).toHaveBeenCalledWith({ settings: { teamSheets: { t1: sheet } } })
  })

  it('accepts the RPC result once the sheet reads back', async () => {
    state.settings = { teamSheets: { t1: sheet } }
    await TeamSheetService.submitTeamSheet('d1', 't1', sheet)
    expect(state.update).not.toHaveBeenCalled()
  })
})

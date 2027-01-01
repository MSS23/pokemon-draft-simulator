import { beforeEach, describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

type Row = { id: string; room_code: string; name: string; created_at: string; status: string; is_public: boolean; max_teams: number; format: string }

/** The drafts table behind a PostgREST that answers at most 1,000 rows, whatever is asked. */
const db = vi.hoisted(() => ({ rows: [] as Row[], filters: [] as string[], failNext: false }))
vi.mock('@/lib/supabase', () => ({ supabase: { from: () => {
  let rows = [...db.rows].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
  let limit = 1000
  let counted = 0
  const q: Record<string, unknown> = {}
  q.select = () => q
  q.order = () => q
  q.limit = (n: number) => { limit = Math.min(limit, n); return q }
  q.or = (filter: string) => {
    db.filters.push(filter)
    const after = filter.match(/^created_at\.lt\."([^"]+)",and\(created_at\.eq\."[^"]+",id\.lt\.([^)]+)\)/)
    const text = filter.match(/^room_code\.ilike\."%(.*?)%",name/)
    if (after) rows = rows.filter(r => r.created_at < after[1] || (r.created_at === after[1] && r.id < after[2]))
    if (text) rows = rows.filter(r => `${r.room_code}\n${r.name}`.toLowerCase().includes(text[1].toLowerCase()))
    return q
  }
  q.then = (resolve: (v: unknown) => void) => {
    counted = rows.length
    if (db.failNext) { db.failNext = false; return resolve({ data: null, count: null, error: { message: 'timeout' } }) }
    resolve({ data: rows.slice(0, limit), count: counted, error: null })
  }
  return q
} } }))
vi.mock('@/lib/notifications', () => ({ notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import DraftManagementPanel from '@/components/admin/DraftManagementPanel'

// Groups of 7 share one creation time, so a page ends between equal times.
const make = (n: number): Row => ({
  id: String(n).padStart(5, '0'), room_code: `R${String(n).padStart(5, '0')}`, name: `Draft ${n}`, status: 'completed', is_public: false, max_teams: 8, format: 'snake',
  created_at: new Date(Date.UTC(2026, 0, 1) + Math.floor(n / 7) * 60_000).toISOString(),
})
const shown = () => screen.queryAllByRole('heading', { level: 3 }).map(h => h.textContent).filter(t => /^R\d{5}$/.test(t ?? ''))

describe('DraftManagementPanel', () => {
  beforeEach(() => { db.rows = Array.from({ length: 1100 }, (_, i) => make(i)); db.filters = []; db.failNext = false })

  it('has no "Delete All" action', async () => {
    render(<DraftManagementPanel />)
    expect(screen.getByText('Draft Management')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /delete all/i })).toBeNull()
    await screen.findByText('Total Drafts: 1100')
  })

  it('counts every draft and finds one past the first 1,000 on the server', async () => {
    render(<DraftManagementPanel />)
    expect(await screen.findByText('Total Drafts: 1100')).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText(/Search by room code/), { target: { value: 'R00003' } })
    await waitFor(() => expect(shown()).toEqual(['R00003']))
    expect(screen.getByText('Matching: 1 · Showing: 1')).toBeInTheDocument()
    expect(screen.getByText('Total Drafts: 1100')).toBeInTheDocument()
  })

  it('pages without a skipped or repeated draft when drafts come and go in between', async () => {
    db.rows = db.rows.slice(0, 120)
    const before = db.rows.map(r => r.room_code)
    render(<DraftManagementPanel />)
    await waitFor(() => expect(shown()).toHaveLength(50))
    db.rows = [...db.rows.filter(r => r.id !== '00119'), make(5000), make(5001)]
    fireEvent.click(screen.getByRole('button', { name: 'Load more drafts' }))
    await waitFor(() => expect(shown()).toHaveLength(100))
    fireEvent.click(screen.getByRole('button', { name: 'Load more drafts' }))
    await waitFor(() => expect(shown()).toHaveLength(120))
    expect([...shown()].sort()).toEqual(before)
    expect(screen.queryByRole('button', { name: 'Load more drafts' })).toBeNull()
  })

  it('keeps the list and says so when a page fails, then goes on from there', async () => {
    render(<DraftManagementPanel />)
    await waitFor(() => expect(shown()).toHaveLength(50))
    db.failNext = true
    fireEvent.click(screen.getByRole('button', { name: 'Load more drafts' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load more drafts. The list above is not complete.')
    expect(shown()).toHaveLength(50)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(shown()).toHaveLength(100))
  })

  it('searches for the typed text, never as a filter or a wildcard', async () => {
    render(<DraftManagementPanel />)
    fireEvent.change(screen.getByPlaceholderText(/Search by room code/), { target: { value: '50%",id.gt.0' } })
    await waitFor(() => expect(db.filters).toContain('room_code.ilike."%50\\\\%\\",id.gt.0%",name.ilike."%50\\\\%\\",id.gt.0%"'))
  })
})

import type { ReactNode } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import SpectatePage from '@/app/spectate/page'

const push = vi.hoisted(() => vi.fn())
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('@/lib/supabase', () => {
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: async () => ({ data: [{
      id: 'draft-id', room_code: 'OPEN01', name: 'Open room', status: 'active', // A day without a pick, but its 24-hour turn is still running.
      updated_at: new Date(Date.now() - 25 * 3_600_000).toISOString(), turn_started_at: new Date().toISOString(), time_limit: 86_400,
      format: 'snake', teams: [{ count: 2 }], max_teams: 4, current_round: 1,
    }] }),
  }
  return { supabase: {
    from: () => query,
    channel: () => ({ on: () => ({ subscribe: () => ({}) }) }),
    removeChannel: () => {},
  } }
})

it('lets a guest watch a public room or submit a valid room code', async () => {
  render(<SpectatePage />)
  expect(await screen.findByRole('link', { name: 'Watch' })).toHaveAttribute('href', '/spectate/OPEN01')
  expect(screen.getByText('Idle')).toBeInTheDocument()
  const code = screen.getByLabelText('Room code')
  const submit = screen.getByRole('button', { name: 'Watch' })
  fireEvent.change(code, { target: { value: '123/45' } })
  expect(submit).toBeDisabled()
  fireEvent.change(code, { target: { value: ' abc123 ' } })
  fireEvent.click(submit)
  expect(push).toHaveBeenCalledWith('/spectate/ABC123')
})

/** /draft/[id]/discord: a failed load is not "not found", and sign-in loads the room again. */
import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

const h = vi.hoisted(() => ({ user: null as { id: string } | null, getDraftState: vi.fn() }))
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'ABC123' }) }))
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: h.user }) }))
vi.mock('@/lib/draft-service', () => ({ DraftService: { invalidateDraftStateCache: () => {}, getDraftState: h.getDraftState } }))
vi.mock('@/components/discord/DiscordSettingsPanel', () => ({ DiscordSettingsPanel: () => <p>panel</p> }))

import DraftDiscordPage from '@/app/draft/[id]/discord/page'

const room = { draft: { id: 'uuid-1', name: 'Friday' }, teams: [] }
beforeEach(() => { h.user = { id: 'host' }; h.getDraftState.mockReset() })

it('offers Try again after a failed load', async () => {
  h.getDraftState.mockRejectedValueOnce(new Error('down')).mockResolvedValue(room)
  render(<DraftDiscordPage />)
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('panel')).toBeVisible()
  expect(screen.queryByText('Draft room not found.')).toBeNull()
})

it('says not found for a hidden room, and opens it once the host is signed in', async () => {
  h.user = null
  h.getDraftState.mockResolvedValueOnce(null).mockResolvedValue(room)
  const view = render(<DraftDiscordPage />)
  expect(await screen.findByText('Draft room not found.')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  h.user = { id: 'host' }
  view.rerender(<DraftDiscordPage />)
  expect(await screen.findByText('panel')).toBeVisible()
})

import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { WorkspaceSyncStatus } from '@/components/prep/PrepSyncStatus'

it('says an outage once, retries every section, and keeps a conflict separate', () => {
  const sync = (status: string, cached = true) => ({ status, cached, retry: vi.fn(), resolve: vi.fn() })
  const [teams, builds, notes] = [sync('error'), sync('error'), sync('conflict')]
  render(<WorkspaceSyncStatus sections={[['Teams', teams], ['Builds', builds], ['Notes', notes]]} />)
  expect(screen.getAllByRole('button', { name: 'Retry sync' })).toHaveLength(1)
  expect(screen.getByText('Prep sync paused. Saved on this device.')).toBeVisible()
  expect(screen.getByText(/Notes differs between devices/)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Retry sync' }))
  expect(teams.retry).toHaveBeenCalledOnce()
  expect(builds.retry).toHaveBeenCalledOnce()
  expect(notes.retry).not.toHaveBeenCalled()
})

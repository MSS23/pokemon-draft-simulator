import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { LaunchNotice } from '@/components/dashboard/LaunchNotice'

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('offers watch and practice, remembering dismissal for only the current account', () => {
  const view = render(<LaunchNotice userId="first" />)
  expect(screen.getByRole('link', { name: 'Watch drafts' })).toHaveAttribute('href', '/spectate')
  expect(screen.getByRole('link', { name: 'Practice' })).toHaveAttribute('href', '/mock-draft?slot=1&start=1')
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss launch notice' }))
  expect(screen.queryByRole('region')).toBeNull()
  view.rerender(<LaunchNotice userId="second" />)
  expect(screen.getByRole('region')).toBeVisible()
  view.unmount()
  render(<LaunchNotice userId="first" />)
  expect(screen.queryByRole('region')).toBeNull()
})

it('allows dismissal when storage is unavailable', () => {
  vi.stubGlobal('localStorage', { getItem: () => { throw Error() }, setItem: () => { throw Error() } })
  render(<LaunchNotice userId="first" />)
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss launch notice' }))
  expect(screen.queryByRole('region')).toBeNull()
})

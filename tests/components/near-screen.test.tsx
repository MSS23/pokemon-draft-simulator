/** Cards far down a page wait for the screen, but are there in a print. */
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { NearScreen } from '@/components/league/NearScreen'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('mounts its children for a print before the browser takes its copy', () => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  render(<NearScreen><p>Kill leaders</p></NearScreen>)
  expect(screen.queryByText('Kill leaders')).toBeNull()
  // No act() and no waiting: the browser prints as soon as the event is over.
  window.dispatchEvent(new Event('beforeprint'))
  expect(screen.getByText('Kill leaders')).toBeInTheDocument()
})

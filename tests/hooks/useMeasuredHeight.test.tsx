import { render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useMeasuredHeight } from '@/hooks/useMeasuredHeight'

const Bar = () => <div ref={useMeasuredHeight('--app-header-height')} />
const published = () => document.documentElement.style.getPropertyValue('--app-header-height')
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('publishes the height the observer reports, without forcing a layout on mount', () => {
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(57)
  let report = () => {}
  vi.stubGlobal('ResizeObserver', class { constructor(callback: () => void) { report = callback } observe() {} disconnect() {} })
  const { unmount } = render(<Bar />)
  expect(height).not.toHaveBeenCalled()
  report()
  expect(published()).toBe('57px')
  unmount()
  expect(published()).toBe('')
})

it('measures at once in a browser without ResizeObserver', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(61)
  vi.stubGlobal('ResizeObserver', undefined)
  render(<Bar />)
  expect(published()).toBe('61px')
})

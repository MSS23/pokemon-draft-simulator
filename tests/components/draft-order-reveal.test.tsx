import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import DraftOrderReveal from '@/components/draft/DraftOrderReveal'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers() })

it('closes itself once, although the room passes a new callback on every countdown second', () => {
  const teams = Array.from({ length: 16 }, (_, i) => ({ id: `t${i}`, name: `Team ${i + 1}`, userName: `Coach ${i + 1}`, draftOrder: i + 1 }))
  const done = vi.fn()
  const reveal = () => <DraftOrderReveal teams={teams} userTeamId="t15" onComplete={() => done()} />
  const { rerender } = render(reveal())
  expect(screen.getByText('Team 16')).toBeTruthy() // full from the first frame
  const pass = (ms: number) => { for (let t = 0; t < ms; t += 100) { act(() => { vi.advanceTimersByTime(100) }); rerender(reveal()) } }
  // 1.44 s of shuffling, 16 x 0.4 s, then 0.8 s.
  pass(9000)
  expect(screen.getByRole('button', { name: 'Continue to draft' })).toBeTruthy()
  expect(done).not.toHaveBeenCalled()
  pass(1500)
  expect(done).toHaveBeenCalledTimes(1)
})

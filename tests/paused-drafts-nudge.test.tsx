import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { selectPausedHostedDrafts, formatPausedFor, type PausableDraft } from '@/lib/paused-drafts'
import { PausedDraftsNudge } from '@/components/dashboard/PausedDraftsNudge'
import { PausedDraftBanner } from '@/components/draft/PausedDraftBanner'

const NOW = Date.parse('2026-11-30T12:00:00Z')
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString()

const draft = (over: Partial<PausableDraft>): PausableDraft => ({
  id: over.id ?? 'd1',
  name: 'League Draft',
  status: 'paused',
  host_id: 'host-1',
  room_code: 'ABC123',
  updated_at: daysAgo(1),
  ...over,
})

describe('selectPausedHostedDrafts', () => {
  it('keeps only paused drafts the user hosts, longest-paused first, capped at 3', () => {
    const drafts = [
      draft({ id: 'a', updated_at: daysAgo(1) }),
      draft({ id: 'b', updated_at: daysAgo(7) }),
      draft({ id: 'c', status: 'active' }),
      draft({ id: 'd', host_id: 'someone-else' }),
      draft({ id: 'e', updated_at: daysAgo(3) }),
      draft({ id: 'f', updated_at: daysAgo(2) }),
      draft({ id: 'g', updated_at: daysAgo(5) }),
    ]
    const { shown, hiddenCount } = selectPausedHostedDrafts(drafts, 'host-1')
    expect(shown.map(d => d.id)).toEqual(['b', 'g', 'e'])
    expect(hiddenCount).toBe(2)
  })

  it('returns nothing without a user', () => {
    expect(selectPausedHostedDrafts([draft({})], null)).toEqual({ shown: [], hiddenCount: 0 })
  })
})

describe('formatPausedFor', () => {
  it('formats days, hours, minutes and just now', () => {
    expect(formatPausedFor(daysAgo(7), NOW)).toBe('paused for 7 days')
    expect(formatPausedFor(daysAgo(1), NOW)).toBe('paused for 1 day')
    expect(formatPausedFor(new Date(NOW - 3 * 3_600_000).toISOString(), NOW)).toBe('paused for 3 hours')
    expect(formatPausedFor(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toBe('paused for 5 minutes')
    expect(formatPausedFor(new Date(NOW - 10_000).toISOString(), NOW)).toBe('paused just now')
    expect(formatPausedFor('not a date', NOW)).toBe('paused just now')
  })
})

describe('PausedDraftsNudge', () => {
  it('renders each draft with a Resume link and the overflow count', () => {
    render(<PausedDraftsNudge drafts={[draft({ name: 'Spring League' })]} hiddenCount={2} />)
    expect(screen.getByText('Your draft Spring League is paused')).toBeTruthy()
    expect(screen.getByRole('link', { name: /resume draft/i }).getAttribute('href')).toBe('/draft/abc123')
    expect(screen.getByText('and 2 more paused drafts')).toBeTruthy()
  })

  it('renders nothing with no paused drafts', () => {
    const { container } = render(<PausedDraftsNudge drafts={[]} hiddenCount={0} />)
    expect(container.innerHTML).toBe('')
  })
})

describe('PausedDraftBanner', () => {
  it('lets the host resume', async () => {
    const onResume = vi.fn().mockResolvedValue(undefined)
    render(<PausedDraftBanner canResume onResume={onResume} />)
    expect(screen.getByText('This draft is paused')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /resume draft/i }))
    await waitFor(() => expect(onResume).toHaveBeenCalledTimes(1))
  })

  it('shows a read-only notice to non-hosts', () => {
    render(<PausedDraftBanner canResume={false} onResume={vi.fn()} />)
    expect(screen.getByText('The host has paused this draft')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /resume/i })).toBeNull()
  })
})

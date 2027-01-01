import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { SlotPreview } from '@/components/mock-draft/SlotPreview'
import { initialPracticeSlot } from '@/lib/mock-draft/slot'

describe('practice slot preview', () => {
  it('keeps the chosen seat through both ends of the snake', () => {
    render(<SlotPreview />)
    expect(screen.getByText('#1, #16 and #17')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: /^Draft slot 8:/ }))
    expect(screen.getByText('#8, #9 and #24')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Practice from slot 8' })).toHaveAttribute('href', '/mock-draft?slot=8&start=1')
    expect(screen.getByRole('link', { name: 'Customize' })).toHaveAttribute('href', '/mock-draft?slot=8')
  })

  it('keeps random selection for absent or invalid positions', () => {
    for (const slot of [null, '', '-1', '9', '3.5', 'bad']) expect(initialPracticeSlot(slot)).toBe('random')
    expect(initialPracticeSlot('7')).toBe('7')
  })
})

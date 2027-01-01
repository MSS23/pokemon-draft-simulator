import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { Progress } from '@/components/ui/progress'

it('tells a screen reader how far the progress is', () => {
  render(<Progress value={40} aria-label="Draft progress" />)
  expect(screen.getByRole('progressbar', { name: 'Draft progress' })).toHaveAttribute('aria-valuenow', '40')
})

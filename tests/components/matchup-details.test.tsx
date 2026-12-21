import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it } from 'vitest'
import { MatchupDetails } from '@/components/league/MatchupDetails'

it('retains damage inputs when a player closes and reopens the panel', async () => {
  const user = userEvent.setup()
  render(<MatchupDetails title="Damage calculator"><input aria-label="Power" /></MatchupDetails>)
  const summary = screen.getByText('Damage calculator')
  const panel = summary.closest('details')
  expect(panel).not.toHaveAttribute('open')
  await user.click(summary)
  expect(panel).toHaveAttribute('open')
  await user.type(screen.getByLabelText('Power'), '80')
  await user.click(summary)
  await user.click(summary)
  expect(screen.getByLabelText('Power')).toHaveValue('80')
})

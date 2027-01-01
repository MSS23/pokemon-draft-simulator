/** A refused or missing clipboard never reads as copied, and the viewer gets the text. */
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toaster } from 'sonner'
import { copyText } from '@/lib/copy-text'
import { EnhancedErrorBoundary } from '@/components/ui/enhanced-error-boundary'
import { InviteShareButton } from '@/components/draft/InviteShareButton'
import { PokePasteExportButton } from '@/components/draft/PokePasteExport'
import { PokePasteExport } from '@/components/pokemon/PokePasteExport'

vi.mock('@/lib/analytics', () => ({ analytics: { inviteCopied: vi.fn() } }))

const noClipboard = () => Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })

describe('without a clipboard (http)', () => {
  beforeEach(noClipboard)

  it('copyText shows one line as it is and keeps the line breaks of a longer text', async () => {
    render(<Toaster />)
    expect(await copyText('https://x.test/a', 'the link')).toBe(false)
    expect(await screen.findByText('Copy it by hand: https://x.test/a')).toBeInTheDocument()
    await copyText('Garchomp\nAbility: Rough Skin', 'the team')
    await waitFor(() => expect(document.querySelector('pre')?.textContent).toBe('Garchomp\nAbility: Rough Skin'))
  })

  it('the invite button shows the link', async () => {
    render(<><Toaster /><InviteShareButton draftId="d1" roomCode="abc123" maxTeams={8} /></>)
    fireEvent.click(screen.getByRole('button', { name: /copy invite link/i }))
    expect(await screen.findByText(/by hand: .*\/join-draft\?code=ABC123/)).toBeInTheDocument()
  })

  it('the PokePaste menu shows the paste', async () => {
    noClipboard()
    render(<><Toaster /><PokePasteExportButton teamName="Rockets" pokemonNames={['Koffing']} /></>)
    const user = userEvent.setup()
    noClipboard() // userEvent.setup installs its own clipboard
    await user.click(screen.getByRole('button', { name: /Export PokePaste/ }))
    await user.click(await screen.findByRole('menuitem', { name: 'Copy to Clipboard' }))
    await waitFor(() => expect(document.querySelector('pre')?.textContent).toContain('=== Rockets ===\n\nKoffing'))
  })

  it('the export dialog selects its text instead of saying Copied', async () => {
    render(<><Toaster /><PokePasteExport embedded teamName="Rockets" pokemon={[{ name: 'koffing' }]} /></>)
    fireEvent.click(screen.getByRole('button', { name: 'Copy to Clipboard' }))
    expect(await screen.findByText('The text is selected. Copy it by hand.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull()
    expect(screen.getByLabelText('PokePaste export text')).toHaveFocus()
  })

  it('the error screen shows the details', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const Broken = () => { throw new Error('Kaboom') }
    render(<><Toaster /><EnhancedErrorBoundary><Broken /></EnhancedErrorBoundary></>)
    const details = screen.queryByRole('button', { name: /details/i })
    if (details && !screen.queryByRole('button', { name: /copy/i })) fireEvent.click(details)
    fireEvent.click(screen.getByRole('button', { name: /copy/i }))
    expect(await screen.findByText(/Could not copy the error details/)).toBeInTheDocument()
  })
})

it.each([
  'src/app/draft/[id]/page.tsx',
  'src/app/draft/[id]/results/page.tsx',
  'src/app/tournament/[id]/page.tsx',
  'src/hooks/useDraftActions.ts',
  'src/components/draft/DraftRecap.tsx',
  'src/components/picks-bans/PlayableExport.tsx',
])('%s copies through copyText only', file => {
  const source = readFileSync(file, 'utf8')
  expect(source).not.toContain('navigator.clipboard')
  expect(source).toContain('await copyText(')
})

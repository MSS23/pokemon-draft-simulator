import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// I-02 / L9: profile save updates the existing row (no user_id in the SET) or
// inserts the first one; a missing row loads fine; prefs save surfaces errors.
const insert = vi.fn()
const update = vi.fn()
const PROFILE = { user_id: 'user_1', username: 'ash', display_name: 'Ash', avatar_url: null, favorite_pokemon: 'Pikachu', bio: null, twitter_profile: null, twitch_channel: null, nationality: null }
let profileRow: typeof PROFILE | null = PROFILE
let readError: { message: string } | null = null
const toastError = vi.fn()
const toastSuccess = vi.fn()

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: () => ({ maybeSingle: async () => ({ data: readError ? null : profileRow, error: readError }) }), // get_my_profile
    from: () => ({
      insert: async (...args: unknown[]) => insert(...args),
      update: (...args: unknown[]) => { update(...args); return { eq: async () => update.mock.results.at(-1)?.value ?? { error: null } } },
    }),
  },
}))
vi.mock('sonner', () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: (...a: unknown[]) => toastSuccess(...a) } }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@clerk/nextjs', () => ({ useClerk: () => ({ signOut: vi.fn() }) }))
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user_1', email: 'a@b.c', user_metadata: { username: 'ashk' } }, loading: false }),
}))
vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }) }))

import SettingsPage from '@/app/settings/page'

describe('SettingsPage saves', () => {
  beforeEach(() => {
    profileRow = PROFILE
    readError = null
    insert.mockReset()
    insert.mockResolvedValue({ error: null })
    update.mockReset()
    update.mockReturnValue({ error: null })
    toastError.mockReset()
    toastSuccess.mockReset()
  })

  it('updates the existing row with only granted columns (no user_id, is_admin, email)', async () => {
    render(<SettingsPage />)
    await userEvent.click(await screen.findByRole('button', { name: /save profile/i }))
    await waitFor(() => expect(update).toHaveBeenCalled())
    const payload = update.mock.calls[0][0] as Record<string, unknown>
    expect(payload).not.toHaveProperty('user_id')
    expect(payload).not.toHaveProperty('is_admin')
    expect(payload).not.toHaveProperty('email')
    expect(payload.username).toBe('ash')
    expect(insert).not.toHaveBeenCalled()
    expect(toastSuccess).toHaveBeenCalledWith('Profile saved!')
  })

  it('loads with no profile row (new Clerk user) and inserts the first row', async () => {
    profileRow = null
    render(<SettingsPage />)
    await userEvent.click(await screen.findByRole('button', { name: /save profile/i }))
    await waitFor(() => expect(insert).toHaveBeenCalled())
    const row = insert.mock.calls[0][0] as Record<string, unknown>
    expect(row.user_id).toBe('user_1')
    expect(row.username).toBe('ashk')
    expect(row.display_name).toBe('ashk')
    expect(toastSuccess).toHaveBeenCalledWith('Profile saved!')
  })

  it('offers a retry, not a blank form that would overwrite the profile, when the read fails', async () => {
    readError = { message: 'timeout' }
    render(<SettingsPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your profile')
    expect(screen.queryByRole('button', { name: /save profile/i })).toBeNull()
    readError = null
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: /save profile/i })).toBeVisible()
    expect(screen.getByDisplayValue('ash')).toBeVisible()
  })

  it('maps a username unique violation to a friendly error', async () => {
    update.mockReturnValue({ error: { code: '23505', message: 'duplicate key value violates unique constraint "user_profiles_username_key"' } })
    render(<SettingsPage />)
    await userEvent.click(await screen.findByRole('button', { name: /save profile/i }))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('That username is already taken'))
    expect(toastSuccess).not.toHaveBeenCalled()
  })

  it('shows an error toast, not success, when saving preferences fails', async () => {
    update.mockReturnValue({ error: { message: 'rls' } })
    render(<SettingsPage />)
    await userEvent.click(await screen.findByRole('tab', { name: /alerts/i }))
    await userEvent.click(await screen.findByRole('button', { name: /save preferences/i }))
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Failed to save preferences'))
    expect(toastSuccess).not.toHaveBeenCalledWith('Preferences saved')
  })
})

// Nothing in the repo sends a push yet, so the page must not offer one.
it('does not offer push notifications', async () => {
  render(<SettingsPage />)
  await userEvent.click(await screen.findByRole('tab', { name: /alerts/i }))
  expect(await screen.findByText('In-App Alert Preferences')).toBeInTheDocument()
  expect(screen.queryByText(/push notifications/i)).toBeNull()
})

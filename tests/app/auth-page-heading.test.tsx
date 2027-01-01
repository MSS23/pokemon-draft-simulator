import { expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('@clerk/nextjs', () => ({ SignIn: () => null, SignUp: () => null }))

import SignInPage from '@/app/sign-in/[[...sign-in]]/page'
import SignUpPage from '@/app/sign-up/[[...sign-up]]/page'

it.each([
  [SignInPage, 'Sign in to DraftPokemon'],
  [SignUpPage, 'Create your DraftPokemon account'],
])('the page has its title before Clerk loads, and gives way to the one in the Clerk card', async (Page, title) => {
  render(await Page({ searchParams: Promise.resolve({}) }))
  const h1 = screen.getByRole('heading', { level: 1, name: title })
  expect(h1).toHaveClass('[body:has(h1.cl-headerTitle)_&]:hidden')
})

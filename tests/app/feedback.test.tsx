import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { NextRequest } from 'next/server'

vi.mock('@/components/layout/SidebarLayout', () => ({ SidebarLayout: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('@/lib/logger', () => ({ createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }) }))

import FeedbackPage from '@/app/feedback/page'

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

const send = async (webhook: string) => {
  vi.resetModules() // the route reads the webhook once, when it loads
  vi.stubEnv('DISCORD_FEEDBACK_WEBHOOK_URL', webhook)
  const { POST } = await import('@/app/api/feedback/route')
  return POST(new NextRequest('http://localhost/api/feedback', {
    method: 'POST', body: JSON.stringify({ category: 'bug', title: 'Broken button', description: 'Nothing happens on click' }),
  }))
}

it('says the feedback was not sent when there is nowhere to send it, or Discord refuses it', async () => {
  const none = await send('')
  expect(none.status).toBe(503)
  expect((await none.json()).error).toMatch(/was not sent/)
  vi.stubGlobal('fetch', vi.fn(async () => new Response('gone', { status: 404 })))
  expect((await send('https://discord.test/hook')).status).toBe(502)
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })))
  expect((await send('https://discord.test/hook')).status).toBe(200)
})

it('the form shows that failure and keeps the text', async () => {
  const error = (await (await send('')).json()).error as string
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error }, { status: 503 })))
  render(<FeedbackPage />)
  fireEvent.click(screen.getByRole('button', { name: /Bug Report/ }))
  fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'Broken button' } })
  fireEvent.change(screen.getByLabelText(/Description/), { target: { value: 'Nothing happens on click' } })
  fireEvent.click(screen.getByRole('button', { name: 'Submit Feedback' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(error)
  expect(screen.getByLabelText(/Description/)).toHaveValue('Nothing happens on click')
})

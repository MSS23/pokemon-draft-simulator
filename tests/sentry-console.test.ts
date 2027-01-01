// @vitest-environment node
import { afterAll, describe, expect, it } from 'vitest'
import * as Sentry from '@sentry/nextjs'
import type { ErrorEvent } from '@sentry/nextjs'
import { isConsoleCrumb, scrubConsoleEvent } from '@/lib/sentry-console'

const captured = (...args: unknown[]) => ({ type: undefined, logger: 'console', message: args.join(' '), extra: { arguments: args } }) as unknown as ErrorEvent
const line = (message: string) => JSON.stringify({ level: 'error', scope: 'Push', message, timestamp: 't', user_id: 'user_abc', error: 'x' })

describe('scrubConsoleEvent', () => {
  it('sends the scope and text of a log line, never its context or other arguments', () => {
    const event = scrubConsoleEvent(captured(line('Failed to store'), 'user_abc'))
    expect(event.message).toBe('[Push] Failed to store')
    expect(JSON.stringify(event)).not.toContain('user_abc')
  })
  it('masks ids spelled out in the text', () => {
    const event = scrubConsoleEvent(captured(line('No participant for user_2ab in 00000000-0000-0000-0000-000000000001')))
    expect(event.message).toBe('[Push] No participant for [id] in [id]')
  })
  it('sends nothing of a line it did not write', () => {
    for (const args of [['raw user_abc'], ['null'], [{ id: 'user_abc' }], []]) {
      expect(JSON.stringify(scrubConsoleEvent(captured(...args)))).not.toContain('user_abc')
    }
  })
  it('leaves other events alone', () => {
    const event = { type: undefined, message: 'as is' } as ErrorEvent
    expect(scrubConsoleEvent(event)).toEqual({ type: undefined, message: 'as is' })
  })
})

describe('through the real SDK', () => {
  afterAll(() => Sentry.close())
  it('no logged id reaches the transport, breadcrumbs included', async () => {
    const sent: string[] = []
    // Built here: stack traces quote the source, so a literal id would be found in it.
    const user = ['user', 'live'].join('_')
    const logged = (message: string) => JSON.stringify({ scope: 'Push', message, user_id: user })
    Sentry.init({
      dsn: 'https://key@example.invalid/1',
      integrations: [Sentry.captureConsoleIntegration({ levels: ['error'] })],
      tracesSampleRate: 1,
      beforeSend: scrubConsoleEvent,
      beforeBreadcrumb: crumb => (isConsoleCrumb(crumb) ? null : crumb),
      transport: () => ({ send: async (envelope: unknown) => { sent.push(JSON.stringify(envelope)); return {} }, flush: async () => true }),
    })
    console.warn(logged('Earlier warning'))
    console.error(logged('First'))
    console.error(logged('Second'), user)
    console.error(logged('Third'), new Error('boom'))
    // Transactions carry breadcrumbs too, and never pass beforeSend.
    Sentry.startSpan({ name: 'sampled request' }, () => console.warn(logged('Inside')))
    await Sentry.flush(2000)
    const all = sent.join('\n')
    for (const text of ['[Push] First', '[Push] Second', 'boom', 'sampled request']) expect(all).toContain(text)
    expect(all).not.toContain(user)
  })
})

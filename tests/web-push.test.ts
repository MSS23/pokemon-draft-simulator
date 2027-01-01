// @vitest-environment node
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { encryptPush, isPushEndpoint, sendPush, vapidHeader, vapidKeys } from '@/lib/web-push'

const b64 = (v: string) => Buffer.from(v, 'base64url')
// RFC 8291 section 5 and appendix A.
const RFC = {
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  sender: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
}
const newKeys = () => {
  const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' })
  return { publicKey: Buffer.concat([Buffer.from([4]), b64(jwk.x!), b64(jwk.y!)]).toString('base64url'), privateKey: jwk.d!, subject: 'mailto:a@b.c' }
}
const keys = newKeys()
const target = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: RFC.p256dh, auth: RFC.auth }
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it('encrypts exactly like the RFC 8291 example', () => {
  const body = encryptPush({ ...target }, 'When I grow up, I want to be a watermelon', { privateKey: b64(RFC.sender), salt: b64(RFC.salt) })
  expect(body.toString('base64url')).toBe(RFC.body)
})

it('signs a VAPID token for the push service, valid for less than a day', () => {
  const now = Date.now()
  const [, token, key] = vapidHeader(target.endpoint, keys, now).match(/^vapid t=(.+), k=(.+)$/)!
  const [head, claims, signature] = token.split('.')
  expect(key).toBe(keys.publicKey)
  expect(JSON.parse(b64(claims).toString())).toEqual({ aud: 'https://fcm.googleapis.com', exp: Math.floor(now / 1000) + 43200, sub: 'mailto:a@b.c' })
  const point = b64(keys.publicKey)
  const publicKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } })
  expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, b64(signature))).toBe(true)
})

it('knows only the real push services', () => {
  for (const ok of [target.endpoint, 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) expect(isPushEndpoint(ok)).toBe(true)
  for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://u:p@fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.com/x', 'https://evilfcm.googleapis.com/x',
    'https://evil.com/?fcm.googleapis.com', 'https://push.apple.com.evil.com', 'https://127.0.0.1/', 'https://169.254.169.254/latest', 'nonsense']) expect(isPushEndpoint(bad)).toBe(false)
})

describe('vapidKeys', () => {
  const set = (k: Partial<typeof keys>) => {
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', k.publicKey ?? '')
    vi.stubEnv('VAPID_PRIVATE_KEY', k.privateKey ?? '')
    vi.stubEnv('VAPID_SUBJECT', k.subject ?? '')
  }
  it('is off unless all three are set and work together', () => {
    set(keys)
    expect(vapidKeys()).toEqual(keys)
    for (const wrong of [{ publicKey: '' }, { privateKey: '' }, { subject: '' }, { subject: 'me' }, { privateKey: newKeys().privateKey }, { privateKey: 'junk' }]) {
      set({ ...keys, ...wrong })
      expect(vapidKeys()).toBeNull()
    }
  })
})

describe('sendPush', () => {
  const answer = vi.fn()
  beforeEach(() => { answer.mockReset(); vi.stubGlobal('fetch', answer) })
  const send = (t = target) => sendPush(t, { a: 1 }, keys, { ttl: 60, topic: 'd' })

  it('tells a dead device from a failure and never throws', async () => {
    for (const [status, result] of [[201, 'sent'], [404, 'gone'], [410, 'gone'], [403, 'failed: HTTP 403'], [500, 'failed: HTTP 500']] as const) {
      answer.mockResolvedValueOnce({ ok: status < 300, status })
      expect(await send()).toBe(result)
    }
    answer.mockRejectedValueOnce(new TypeError('offline'))
    expect(await send()).toBe('failed: TypeError')
    expect(answer.mock.calls[0][1]).toMatchObject({ redirect: 'manual', headers: { TTL: '60', Topic: 'd', 'Content-Encoding': 'aes128gcm' } })
  })

  it('calls no other host, whatever is stored', async () => {
    expect(await send({ ...target, endpoint: 'https://169.254.169.254/latest' })).toBe('gone')
    expect(answer).not.toHaveBeenCalled()
  })
})

/**
 * Web Push sender (server only): RFC 8291 encryption and RFC 8292 VAPID on node:crypto, checked
 * against the RFC 8291 example in tests/web-push.test.ts. Off unless all three VAPID variables are set.
 */
import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign } from 'node:crypto'

export interface PushTarget { endpoint: string; p256dh: string; auth: string }
export interface VapidKeys { publicKey: string; privateKey: string; subject: string }

const b64 = (value: string) => Buffer.from(value, 'base64url') // reads plain base64 too

/** null = push is off: a variable is missing, or they cannot work (no key pair, or a subject Apple refuses). */
export function vapidKeys(): VapidKeys | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim()
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim()
  const subject = process.env.VAPID_SUBJECT?.trim()
  if (!publicKey || !privateKey || !subject || !/^(mailto:.+@|https:\/\/)./.test(subject)) return null
  try {
    const pair = createECDH('prime256v1')
    pair.setPrivateKey(b64(privateKey))
    return pair.getPublicKey().equals(b64(publicKey)) ? { publicKey, privateKey, subject } : null
  } catch {
    return null
  }
}

// Subscriptions come from browsers, so the address is user input: send only to the real push services.
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/]
export function isPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint)
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && PUSH_HOSTS.some(host => host.test(url.hostname))
  } catch {
    return false
  }
}

const hkdf = (key: Buffer, salt: Buffer, info: string | Buffer, length: number) => Buffer.from(hkdfSync('sha256', key, salt, info, length))

/** One aes128gcm record. `fixed` is for the RFC test vector only. */
export function encryptPush(target: PushTarget, text: string, fixed?: { privateKey: Buffer; salt: Buffer }): Buffer {
  const theirs = b64(target.p256dh)
  const ecdh = createECDH('prime256v1')
  if (fixed) ecdh.setPrivateKey(fixed.privateKey)
  else ecdh.generateKeys()
  const ours = ecdh.getPublicKey()
  const salt = fixed?.salt ?? randomBytes(16)
  const key = hkdf(ecdh.computeSecret(theirs), b64(target.auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours]), 32)
  const cipher = createCipheriv('aes-128-gcm', hkdf(key, salt, 'Content-Encoding: aes128gcm\0', 16), hkdf(key, salt, 'Content-Encoding: nonce\0', 12))
  const recordSize = Buffer.alloc(4)
  recordSize.writeUInt32BE(4096)
  return Buffer.concat([salt, recordSize, Buffer.from([ours.length]), ours, cipher.update(text), cipher.update(Buffer.from([2])), cipher.final(), cipher.getAuthTag()])
}

export function vapidHeader(endpoint: string, keys: VapidKeys, nowMs = Date.now()): string {
  const point = b64(keys.publicKey) // 0x04, x, y
  const key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: b64(keys.privateKey).toString('base64url'), x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33, 65).toString('base64url') } })
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: keys.subject })}`
  const signature = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')
  return `vapid t=${unsigned}.${signature}, k=${point.toString('base64url')}`
}

/** 'gone' = the browser dropped this subscription, delete it; a string with a reason otherwise. Never throws. */
export async function sendPush(target: PushTarget, payload: object, keys: VapidKeys, { ttl, topic }: { ttl: number; topic: string }): Promise<'sent' | 'gone' | `failed: ${string}`> {
  if (!isPushEndpoint(target.endpoint)) return 'gone'
  try {
    const res = await fetch(target.endpoint, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: vapidHeader(target.endpoint, keys),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(ttl),
        Urgency: 'high',
        // A phone that was offline gets only the newest alert of this draft.
        Topic: topic,
      },
      body: new Uint8Array(encryptPush(target, JSON.stringify(payload))),
    })
    return res.ok ? 'sent' : res.status === 404 || res.status === 410 ? 'gone' : `failed: HTTP ${res.status}`
  } catch (err) {
    return `failed: ${err instanceof Error ? err.name : 'error'}`
  }
}

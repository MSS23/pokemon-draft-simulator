import { expect, it } from 'vitest'
import { EMPTY_TRAINER, readTrainer, TRAINER_FIELDS, trainerKey } from '@/lib/prep/trainer-info'
import { trainerSchema } from '@/lib/prep/trainer-schema'

it('one record per account, whatever league or draft it was opened from', () => {
  expect(trainerKey('prep:l1:user_a')).toBe('prep:account:user_a:trainer')
  expect(trainerKey('prep:draft:d1:user_a')).toBe('prep:account:user_a:trainer')
  expect(trainerKey('prep:l1:user_b')).toBe('prep:account:user_b:trainer')
  expect(trainerKey(null)).toBeNull()
})

it('bounds and flattens every field, and the server accepts the result', () => {
  const info = readTrainer(Object.fromEntries(TRAINER_FIELDS.map(f => [f.key, `A\n<b>\u202E${'x'.repeat(200)}`])))
  for (const f of TRAINER_FIELDS) {
    expect(info[f.key]).toHaveLength(f.max)
    expect(info[f.key].startsWith('A <b>x')).toBe(true)
  }
  expect(trainerSchema.safeParse(info).success).toBe(true)
  expect(trainerSchema.safeParse({ ...info, player: 'a\nb' }).success).toBe(false)
  expect(trainerSchema.safeParse({ ...info, player: 'x'.repeat(61) }).success).toBe(false)
  expect(trainerSchema.safeParse({ ...info, email: 'x' }).success).toBe(false)
})

it('reads anything corrupt as empty', () => {
  for (const raw of [null, 'x', 4, [], { player: 7 }]) expect(readTrainer(raw)).toEqual(EMPTY_TRAINER)
})

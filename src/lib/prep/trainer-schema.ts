/** Server-side shape of the trainer record (PUT /api/user/prep). Apart from trainer-info, so the browser does not load zod for it. */
import { z } from 'zod'
import { oneLine } from '@/lib/one-line'
import { TRAINER_FIELDS, type TrainerInfo } from './trainer-info'

const field = (key: keyof TrainerInfo) => {
  const { max } = TRAINER_FIELDS.find(f => f.key === key)!
  return z.string().max(max).refine(s => s === oneLine(s, max), 'One line only')
}
export const trainerSchema = z.strictObject({
  player: field('player'), profile: field('profile'), playerId: field('playerId'), battleTeam: field('battleTeam'),
})

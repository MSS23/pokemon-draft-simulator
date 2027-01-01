/**
 * The coach's own details for the printable team sheet. One record per account (not per league or
 * matchup), so it is filled in once: `prep:account:<user>:trainer`.
 */
import { oneLine } from '@/lib/one-line'

export const TRAINER_FIELDS = [
  { key: 'player', label: 'Player name', max: 60, autoComplete: 'name' },
  { key: 'profile', label: 'Switch profile', max: 30, autoComplete: 'off' },
  { key: 'playerId', label: 'Player ID', max: 20, autoComplete: 'off' },
  { key: 'battleTeam', label: 'Battle team name', max: 40, autoComplete: 'off' },
] as const
export type TrainerInfo = Record<typeof TRAINER_FIELDS[number]['key'], string>

export const EMPTY_TRAINER: TrainerInfo = { player: '', profile: '', playerId: '', battleTeam: '' }

/** The account is the last part of a prep store key (prep:<league>:<user>, prep:draft:<draft>:<user>). */
export const trainerKey = (storeKey: string | null): string | null =>
  storeKey ? `prep:account:${storeKey.split(':').pop()}:trainer` : null

/** Anything read back from storage -> bounded one-line fields. */
export function readTrainer(raw: unknown): TrainerInfo {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return Object.fromEntries(TRAINER_FIELDS.map(f => [f.key, oneLine(r[f.key], f.max)])) as TrainerInfo
}

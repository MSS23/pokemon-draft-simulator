/**
 * Field effects Matchup Prep applies on its own: auto weather and Commander.
 * Names are catalogue names ("dondozo", "tatsugiri-curly"); abilities any spelling.
 */
import type { BaseStats, DamageInput } from '@/lib/matchup-calc'
import type { PrepRules } from './format-rules'
import { toId } from './ids'

export type Weather = NonNullable<DamageInput['weather']>

const WEATHER_SETTERS: Record<string, Weather> = {
  drought: 'Sun', orichalcumpulse: 'Sun', drizzle: 'Rain', sandstream: 'Sand', snowwarning: 'Snow',
}

/**
 * Weather when these Pokemon are on the field. With two setters the slower one
 * wins: it switches in, and sets its weather, last. Snow Warning sets Hail in Gen 6.
 */
export function autoWeather(mons: { ability?: string; speed: number }[], rules: Pick<PrepRules, 'snow'>): Weather | undefined {
  const setters = mons.filter(m => m.ability && WEATHER_SETTERS[toId(m.ability)])
  if (setters.length === 0) return undefined
  const slowest = setters.reduce((a, b) => (b.speed < a.speed ? b : a))
  const weather = WEATHER_SETTERS[toId(slowest.ability!)]
  return weather === 'Snow' ? rules.snow : weather
}

const COMMANDER_BOOSTS: Partial<BaseStats> = { atk: 2, def: 2, spa: 2, spd: 2, spe: 2 }

/** Commander's +2 in every stat for a Dondozo whose team also has a Tatsugiri; otherwise undefined. */
export function commanderBoosts(name: string, teamNames: string[]): Partial<BaseStats> | undefined {
  const isDondozo = toId(name).startsWith('dondozo')
  return isDondozo && teamNames.some(n => toId(n).startsWith('tatsugiri')) ? COMMANDER_BOOSTS : undefined
}

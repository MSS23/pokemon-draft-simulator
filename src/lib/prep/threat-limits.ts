/** What a stored threat book may hold. Apart from threat-matrix.ts, so that the autosave route does not load the damage and type logic. */
export const RATINGS = ['favoured', 'even', 'risky', 'noanswer'] as const

/** A roster is at most 15, so 240 pairs is every cell with room for trades. */
export const THREAT_LIMITS = { pairs: 240, note: 140, line: 160, pinsPerPair: 6, pins: 60 } as const

export const PAIR_KEY = /^[\w-]{1,80}\|[\w-]{1,80}$/

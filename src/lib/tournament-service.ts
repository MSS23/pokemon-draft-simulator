/**
 * Tournament Bracket System
 * Supports multiple tournament formats:
 * - Single Elimination
 * - Double Elimination
 * - Swiss System
 * - Round Robin
 */

export type TournamentFormat = 'single-elimination' | 'double-elimination' | 'swiss' | 'round-robin'
export type MatchStatus = 'pending' | 'in-progress' | 'completed' | 'bye'

export interface Participant {
  id: string
  name: string
  teamId?: string
  seed?: number
  wins: number
  losses: number
  draws: number
  buchholz?: number // Swiss tiebreaker
  matchPoints: number
}

export interface Match {
  id: string
  roundNumber: number
  matchNumber: number
  participant1?: Participant
  participant2?: Participant
  winner?: Participant
  loser?: Participant
  status: MatchStatus
  score?: {
    participant1: number
    participant2: number
  }
  bracket?: 'winners' | 'losers' // For double elimination
  nextMatchId?: string
  loserNextMatchId?: string // For double elimination
}

export interface Round {
  roundNumber: number
  name: string
  matches: Match[]
  bracket?: 'winners' | 'losers'
}

export interface Tournament {
  id: string
  name: string
  format: TournamentFormat
  participants: Participant[]
  rounds: Round[]
  status: 'setup' | 'in-progress' | 'completed'
  winner?: Participant
  createdAt: Date
  startedAt?: Date
  completedAt?: Date
  settings: {
    bestOf?: number // Best of X games
    swissRounds?: number // Number of rounds for Swiss
    pointsForWin: number
    pointsForDraw: number
    pointsForLoss: number
  }
}

/**
 * Create a new tournament
 */
export function createTournament(
  name: string,
  format: TournamentFormat,
  participants: Omit<Participant, 'wins' | 'losses' | 'draws' | 'matchPoints'>[],
  settings?: Partial<Tournament['settings']>
): Tournament {
  const fullParticipants: Participant[] = participants.map(p => ({
    ...p,
    wins: 0,
    losses: 0,
    draws: 0,
    matchPoints: 0,
  }))

  return {
    id: generateId(),
    name,
    format,
    participants: fullParticipants,
    rounds: [],
    status: 'setup',
    createdAt: new Date(),
    settings: {
      bestOf: 1,
      swissRounds: calculateSwissRounds(participants.length),
      pointsForWin: 3,
      pointsForDraw: 1,
      pointsForLoss: 0,
      ...settings,
    },
  }
}

/**
 * Start tournament and generate brackets
 */
export function startTournament(tournament: Tournament): Tournament {
  const shuffled = shuffleParticipants(tournament.participants)
  let rounds: Round[] = []

  switch (tournament.format) {
    case 'single-elimination':
      rounds = generateSingleEliminationBracket(shuffled)
      break
    case 'double-elimination':
      rounds = generateDoubleEliminationBracket(shuffled)
      break
    case 'swiss':
      rounds = generateSwissRound(shuffled, 1, tournament.settings.swissRounds || 0)
      break
    case 'round-robin':
      rounds = generateRoundRobinBracket(shuffled)
      break
  }

  return {
    ...tournament,
    participants: shuffled,
    rounds,
    status: 'in-progress',
    startedAt: new Date(),
  }
}

/**
 * Generate Single Elimination Bracket
 */
function generateSingleEliminationBracket(participants: Participant[]): Round[] {
  if (participants.length < 2) {
    throw new Error('A tournament needs at least 2 participants')
  }

  const bracketSize = 2 ** Math.ceil(Math.log2(participants.length))
  const totalRounds = Math.log2(bracketSize)
  const firstRoundMatchCount = bracketSize / 2
  const rounds: Round[] = []

  // Build every round up front. The previous implementation only constructed
  // later rounds from already-known bye winners, so a four-player tournament
  // had no final at all.
  for (let roundNumber = 1; roundNumber <= totalRounds; roundNumber++) {
    const matchCount = bracketSize / 2 ** roundNumber
    const matches: Match[] = Array.from({ length: matchCount }, (_, index) => ({
      id: `round-${roundNumber}-match-${index + 1}`,
      roundNumber,
      matchNumber: index + 1,
      status: 'pending' as MatchStatus,
      nextMatchId: roundNumber < totalRounds
        ? `round-${roundNumber + 1}-match-${Math.floor(index / 2) + 1}`
        : undefined,
    }))

    rounds.push({
      roundNumber,
      name: getRoundName(roundNumber, totalRounds),
      matches,
    })
  }

  // Standard seeded bracket order (e.g. size 8 → 1v8, 4v5, 2v7, 3v6): keeps
  // seeds 1 and 2 in opposite halves and gives byes to the TOP seeds. The old
  // code packed all byes into the first slots, so with 6 players seeds 1 and 2
  // both landed in the same semi-final.
  let seedSlots = [1]
  while (seedSlots.length < bracketSize) {
    const mirror = seedSlots.length * 2 + 1
    seedSlots = seedSlots.flatMap(s => [s, mirror - s])
  }

  const firstRound = rounds[0]
  for (let index = 0; index < firstRoundMatchCount; index++) {
    const match = firstRound.matches[index]
    const seedA = seedSlots[index * 2]
    const seedB = seedSlots[index * 2 + 1]
    const pA = participants[seedA - 1]
    const pB = participants[seedB - 1]

    if (pA && pB) {
      match.participant1 = pA
      match.participant2 = pB
    } else {
      // One side is beyond the field — a bye that advances the real seed.
      // (Each seeded pair sums to bracketSize+1, so exactly one side is real
      // whenever byesNeeded > 0.)
      const real = (pA ?? pB)!
      match.participant1 = real
      match.participant2 = {
        id: `bye-${index + 1}`,
        name: 'BYE',
        seed: pA ? seedB : seedA,
        wins: 0,
        losses: 0,
        draws: 0,
        matchPoints: 0,
      }
      match.winner = real
      match.status = 'completed'
    }
  }

  // Seed bye winners into their exact next-round slot.
  advanceWinners(rounds, 'single-elimination')
  return rounds
}

/**
 * Generate Double Elimination Bracket
 */
function generateDoubleEliminationBracket(participants: Participant[]): Round[] {
  void participants
  throw new Error('Double-elimination tournaments are not available yet')
}

/**
 * Generate Swiss Round
 */
function generateSwissRound(
  participants: Participant[],
  roundNumber: number,
  totalRounds: number
): Round[] {
  const rounds: Round[] = []

  for (let r = 1; r <= totalRounds; r++) {
    const matches: Match[] = []

    // Sort by match points and buchholz
    const sorted = [...participants].sort((a, b) => {
      if (b.matchPoints !== a.matchPoints) return b.matchPoints - a.matchPoints
      return (b.buchholz || 0) - (a.buchholz || 0)
    })

    // Pair participants with similar scores
    const paired = new Set<string>()

    for (let i = 0; i < sorted.length; i++) {
      if (paired.has(sorted[i].id)) continue

      let opponent = null
      for (let j = i + 1; j < sorted.length; j++) {
        if (!paired.has(sorted[j].id)) {
          opponent = sorted[j]
          paired.add(sorted[j].id)
          break
        }
      }

      if (opponent) {
        matches.push({
          id: `swiss-r${r}-m${matches.length + 1}`,
          roundNumber: r,
          matchNumber: matches.length + 1,
          participant1: sorted[i],
          participant2: opponent,
          status: 'pending',
        })
        paired.add(sorted[i].id)
      } else {
        // Bye if odd number
        matches.push({
          id: `swiss-r${r}-bye`,
          roundNumber: r,
          matchNumber: matches.length + 1,
          participant1: sorted[i],
          status: 'bye',
          winner: sorted[i],
        })
        paired.add(sorted[i].id)
      }
    }

    rounds.push({
      roundNumber: r,
      name: `Round ${r}`,
      matches,
    })
  }

  return rounds
}

/**
 * Generate Round Robin Bracket
 */
function generateRoundRobinBracket(participants: Participant[]): Round[] {
  const rounds: Round[] = []
  const n = participants.length
  const isOdd = n % 2 !== 0

  // Add dummy participant if odd
  const players = isOdd ? [...participants, null] : [...participants]
  const totalRounds = players.length - 1

  for (let round = 0; round < totalRounds; round++) {
    const matches: Match[] = []

    for (let i = 0; i < players.length / 2; i++) {
      const home = players[i]
      const away = players[players.length - 1 - i]

      if (home && away) {
        matches.push({
          id: `rr-r${round + 1}-m${i + 1}`,
          roundNumber: round + 1,
          matchNumber: i + 1,
          participant1: home,
          participant2: away,
          status: 'pending',
        })
      }
    }

    rounds.push({
      roundNumber: round + 1,
      name: `Round ${round + 1}`,
      matches,
    })

    // Rotate for next round (keep first player fixed)
    const last = players.pop()!
    players.splice(1, 0, last)
  }

  return rounds
}

/**
 * Report match result
 */
export function reportMatchResult(
  tournament: Tournament,
  matchId: string,
  winnerId: string,
  score?: { participant1: number; participant2: number }
): Tournament {
  const targetMatch = tournament.rounds
    .flatMap(round => round.matches)
    .find(match => match.id === matchId)

  if (!targetMatch) throw new Error('Tournament match not found')
  if (targetMatch.status === 'completed') return tournament
  if (targetMatch.participant1?.id !== winnerId && targetMatch.participant2?.id !== winnerId) {
    throw new Error('Winner is not a participant in this match')
  }

  const updatedRounds = tournament.rounds.map(round => ({
    ...round,
    matches: round.matches.map(match => {
      if (match.id === matchId) {
        const winner = match.participant1?.id === winnerId
          ? match.participant1
          : match.participant2!
        const loser = match.participant1?.id === winnerId
          ? match.participant2!
          : match.participant1!

        // Update participant records
        winner.wins++
        winner.matchPoints += tournament.settings.pointsForWin
        loser.losses++
        loser.matchPoints += tournament.settings.pointsForLoss

        return {
          ...match,
          winner,
          loser,
          status: 'completed' as MatchStatus,
          score,
        }
      }
      return match
    }),
  }))

  // Advance winners to next round
  advanceWinners(updatedRounds, tournament.format)

  // Check if tournament is complete
  const allMatchesComplete = updatedRounds.every(round =>
    round.matches.every(match => match.status === 'completed' || match.status === 'bye')
  )

  let tournamentWinner: Participant | undefined
  if (allMatchesComplete) {
    const finalRound = updatedRounds[updatedRounds.length - 1]
    const finalMatch = finalRound.matches[0]
    tournamentWinner = finalMatch?.winner
  }

  return {
    ...tournament,
    rounds: updatedRounds,
    status: allMatchesComplete ? 'completed' : 'in-progress',
    winner: tournamentWinner,
    completedAt: allMatchesComplete ? new Date() : undefined,
  }
}

/**
 * Advance winners to next matches
 */
function advanceWinners(rounds: Round[], format: TournamentFormat) {
  if (format === 'single-elimination' || format === 'double-elimination') {
    rounds.forEach((round, roundIndex) => {
      round.matches.forEach(match => {
        if (match.winner && match.nextMatchId && roundIndex < rounds.length - 1) {
          const nextRound = rounds[roundIndex + 1]
          const nextMatch = nextRound.matches.find(m => m.id === match.nextMatchId)

          if (nextMatch) {
            const useFirstSlot = match.matchNumber % 2 === 1
            const current = useFirstSlot ? nextMatch.participant1 : nextMatch.participant2
            if (!current || current.id === match.winner.id) {
              if (useFirstSlot) nextMatch.participant1 = match.winner
              else nextMatch.participant2 = match.winner
            }
          }
        }

        // Handle losers bracket for double elimination
        if (format === 'double-elimination' && match.loser && match.loserNextMatchId) {
          const loserMatch = rounds
            .flatMap(r => r.matches)
            .find(m => m.id === match.loserNextMatchId)

          if (loserMatch) {
            if (!loserMatch.participant1) {
              loserMatch.participant1 = match.loser
            } else if (!loserMatch.participant2) {
              loserMatch.participant2 = match.loser
            }
          }
        }
      })
    })
  }
}

/**
 * Calculate Buchholz score for Swiss
 */
export function calculateBuchholz(participant: Participant, tournament: Tournament): number {
  let buchholz = 0

  tournament.rounds.forEach(round => {
    round.matches.forEach(match => {
      if (
        match.participant1?.id === participant.id ||
        match.participant2?.id === participant.id
      ) {
        const opponent =
          match.participant1?.id === participant.id
            ? match.participant2
            : match.participant1

        if (opponent) {
          buchholz += opponent.matchPoints
        }
      }
    })
  })

  return buchholz
}

/**
 * Get standings
 */
export function getStandings(tournament: Tournament): Participant[] {
  // Update buchholz for Swiss
  if (tournament.format === 'swiss') {
    tournament.participants.forEach(p => {
      p.buchholz = calculateBuchholz(p, tournament)
    })
  }

  return [...tournament.participants].sort((a, b) => {
    // Sort by match points first
    if (b.matchPoints !== a.matchPoints) return b.matchPoints - a.matchPoints

    // Then by wins
    if (b.wins !== a.wins) return b.wins - a.wins

    // Then by buchholz (Swiss tiebreaker)
    if (tournament.format === 'swiss') {
      return (b.buchholz || 0) - (a.buchholz || 0)
    }

    // Then by losses (fewer is better)
    return a.losses - b.losses
  })
}

/**
 * Utility functions
 */
function getRoundName(roundNum: number, totalRounds: number): string {
  const remaining = totalRounds - roundNum + 1

  if (remaining === 1) return 'Finals'
  if (remaining === 2) return 'Semi-Finals'
  if (remaining === 3) return 'Quarter-Finals'

  return `Round ${roundNum}`
}

function calculateSwissRounds(participantCount: number): number {
  // Recommended: log2(participants) rounded up
  return Math.ceil(Math.log2(participantCount))
}

function shuffleParticipants(participants: Participant[]): Participant[] {
  // Seed-based ordering (if seeds exist)
  if (participants.every(p => p.seed)) {
    return [...participants].sort((a, b) => (a.seed || 0) - (b.seed || 0))
  }

  // Random shuffle
  const shuffled = [...participants]
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }
  return shuffled
}

function generateId(): string {
  return `tournament-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
}

/**
 * Get match by ID
 */
export function getMatch(tournament: Tournament, matchId: string): Match | undefined {
  return tournament.rounds.flatMap(r => r.matches).find(m => m.id === matchId)
}

/**
 * Get active matches (in-progress or pending)
 */
export function getActiveMatches(tournament: Tournament): Match[] {
  return tournament.rounds
    .flatMap(r => r.matches)
    .filter(m => m.status === 'pending' || m.status === 'in-progress')
}

/**
 * Export tournament to JSON
 */
export function exportTournament(tournament: Tournament): string {
  return JSON.stringify(tournament, null, 2)
}

/**
 * Import tournament from JSON
 */
export function importTournament(json: string): Tournament {
  const data = JSON.parse(json)
  return {
    ...data,
    createdAt: new Date(data.createdAt),
    startedAt: data.startedAt ? new Date(data.startedAt) : undefined,
    completedAt: data.completedAt ? new Date(data.completedAt) : undefined,
  }
}

interface SentScore { homeScore: number; awayScore: number; winnerTeamId: string | null; series?: [number, number] }

export interface SentResults {
  /** waiting = only I sent one; confirm = only they did; differ = both, not the same; approval = both agree, the host decides. */
  kind: 'waiting' | 'confirm' | 'differ' | 'approval'
  /** Scores with my side first. */
  mine?: string
  theirs?: string
  /** The opponent's result exactly as sent: the database confirms a match only on identical values. */
  sentByThem?: SentScore
  /** They named no winner (live scoring can end level). A knockout needs one, so it cannot be confirmed. */
  noWinner?: boolean
}

/** What the two players of an open match have sent so far (confirm_match_side keeps it in the notes), from one side. */
export function sentResults(match: { homeTeamId: string; awayTeamId: string; status: string; notes?: string | null }, teamId: string | null | undefined): SentResults | null {
  const side = teamId === match.homeTeamId ? 'home' : teamId === match.awayTeamId ? 'away' : null
  if (!side || match.status === 'completed' || match.status === 'cancelled') return null
  let notes: { submissions?: { home?: SentScore; away?: SentScore }; confirmationStatus?: string } | null
  try { notes = JSON.parse(match.notes ?? 'null') } catch { return null }
  const [mine, theirs] = [notes?.submissions?.[side], notes?.submissions?.[side === 'home' ? 'away' : 'home']]
  if (!mine && !theirs) return null
  const score = (sent?: SentScore) => {
    if (!sent) return undefined
    const [home, away] = sent.series ?? [sent.homeScore, sent.awayScore]
    return side === 'home' ? `${home}-${away}` : `${away}-${home}`
  }
  return {
    kind: !theirs ? 'waiting' : !mine ? 'confirm' : notes?.confirmationStatus === 'awaiting_approval' ? 'approval' : 'differ',
    mine: score(mine), theirs: score(theirs), sentByThem: theirs,
    ...(theirs && ![match.homeTeamId, match.awayTeamId].includes(theirs.winnerTeamId ?? '') && { noWinner: true }),
  }
}

/** One sentence for the player about sentResults(). */
export function sentResultsText(sent: SentResults, opponent: string): string {
  if (sent.noWinner) return `${opponent} sent ${sent.theirs} (your score first) without a winner. Send the full result and ask ${opponent} to send theirs again.`
  switch (sent.kind) {
    case 'waiting': return `You sent ${sent.mine}. Waiting for ${opponent} to confirm.`
    case 'confirm': return `${opponent} sent ${sent.theirs} (your score first). Confirm it or send yours.`
    case 'approval': return `You both sent ${sent.mine}. Waiting for the host to approve it.`
    case 'differ': return sent.mine === sent.theirs
      ? `You both sent ${sent.mine}, but the details differ. Accept ${opponent}'s result or change yours.`
      : `Results differ: you sent ${sent.mine}, ${opponent} sent ${sent.theirs} (your score first). Accept theirs or change yours.`
  }
}

/**
 * Whether /tournament/[id] should keep refetching: in the lobby (new players) and while the
 * bracket is being played (results recorded by other people), until there is a champion.
 */
export function shouldPollTournament(isLobby: boolean, leagueStatus: string | null | undefined, hasChampion: boolean): boolean {
  return isLobby || (leagueStatus === 'active' && !hasChampion)
}

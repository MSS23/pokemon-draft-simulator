export interface Pokemon {
  id: string
  name: string
  types: PokemonType[]
  stats: PokemonStats
  abilities: string[]
  sprite: string
  cost: number
  isLegal: boolean
  moves?: Move[]
  isLegendary?: boolean
  isMythical?: boolean
  isParadox?: boolean
  generation?: number
  tier?: string
}

export interface PokemonType {
  name: string
  color: string
}

export interface PokemonStats {
  hp: number
  attack: number
  defense: number
  specialAttack: number
  specialDefense: number
  speed: number
  total: number
}

export interface Move {
  id: number
  name: string
  type: string
  power: number | null
  accuracy: number | null
  pp: number
  priority: number
  damageClass: 'physical' | 'special' | 'status'
  learnMethod: 'level-up' | 'machine' | 'tutor' | 'egg' | 'other'
  levelLearnedAt: number | null
  description: string
}

export interface MoveLearnDetails {
  level: number | null
  method: string
  version: string
}

export interface Draft {
  id: string
  name: string
  hostId: string
  format: 'snake' | 'auction' // DB-level; user-facing type is stored in settings.draftType
  ruleset: string
  budgetPerTeam: number
  maxTeams: number
  status: 'setup' | 'active' | 'completed' | 'paused' | 'deleted'
  currentTurn: number | null
  currentRound: number
  settings: DraftSettings
  roomCode: string | null
  isPublic: boolean
  spectatorCount: number
  description: string | null
  tags: string[] | null
  hasPassword: boolean
  customFormatId: string | null
  turnStartedAt: string | null
  deletedAt: string | null
  deletedBy: string | null
  createdAt: string
  updatedAt: string
}

export interface TierDefinition {
  name: string        // e.g. "S", "A", "B"
  label: string       // e.g. "S Tier"
  cost: number        // points shown for Pokemon in this tier
  minCost: number     // pokemon costing >= minCost (format cost) belong to this tier
  color: string       // hex color
  /** Exact number of roster slots each team may fill from this tier. */
  slotsPerTeam: number
}

export interface DraftSettings {
  timePerPick?: number
  timePerBid?: number
  timeLimit?: number
  pokemonPerTeam?: number
  formatId?: string
  /** Exact server-enforced National Dex pool captured when the draft is created. */
  allowedPokemonIds?: string[]
  allowUndos?: boolean
  requireFullRoster?: boolean
  maxPokemonPerTeam?: number
  // Draft type and scoring system
  draftType?: 'tiered' | 'points' | 'auction'
  scoringSystem?: 'budget' | 'tiered'
  tierConfig?: { tiers: TierDefinition[] }
  // League settings
  createLeague?: boolean
  splitIntoConferences?: boolean
  leagueWeeks?: number
  /** Night pause: the pick clock stops between start and end local time (src/lib/draft-clock.ts). */
  quietHours?: { start: string; end: string; timeZone: string }
  /** 'wishlist_then_skip': timeout takes a wishlist pick or skips; skipped picks are made up after the regular rounds. Default 'autopick'. */
  timeoutAction?: 'autopick' | 'wishlist_then_skip'
  /** Pick limit (seconds) for a team whose previous turn was skipped. */
  skipPenaltySeconds?: number
  /** "At most maxCount Pokemon costing minCost..maxCost" per team (no maxCost = no upper bound). */
  priceCaps?: Array<{ minCost: number; maxCost?: number; maxCount: number }>
  [key: string]: unknown
}

export interface Team {
  id: string
  draftId: string
  name: string
  ownerId: string | null
  budgetRemaining: number
  draftOrder: number
  undosRemaining: number
  picks: Pick[]
  // League identity fields (sheet-aligned — see migrations/add-team-identity-fields.sql)
  logoUrl?: string | null
  abbreviation?: string | null
  coachDisplayName?: string | null
  discordHandle?: string | null
  divisionName?: string | null
}

export interface Pick {
  id: string
  draftId: string
  teamId: string
  pokemonId: string
  pokemonName: string
  cost: number
  pickOrder: number
  round: number
  tierName?: string | null
  createdAt: string
}

export interface Participant {
  id: string
  draftId: string
  userId: string | null
  displayName: string
  teamId: string | null
  isHost: boolean
  isAdmin: boolean
  lastSeen: string
}

export interface Auction {
  id: string
  draftId: string
  pokemonId: string
  pokemonName: string
  nominatedBy: string
  currentBid: number
  currentBidder: string | null
  auctionEnd: string
  status: 'active' | 'completed' | 'cancelled'
}

export interface PokemonTier {
  id: string
  draftId: string
  pokemonId: string
  pokemonName: string
  cost: number
  isLegal: boolean
}

export interface BidHistory {
  id: string
  auctionId: string
  teamId: string
  teamName: string
  bidAmount: number
  timestamp: string
  draftId: string
}

export interface WishlistItem {
  id: string
  draftId: string
  participantId: string
  pokemonId: string
  pokemonName: string
  priority: number
  isAvailable: boolean
  cost: number
  createdAt: string
  updatedAt: string
}

export interface CustomFormat {
  id: string
  name: string
  description: string | null
  createdByUserId: string | null
  createdByDisplayName: string
  isPublic: boolean
  pokemonPricing: Record<string, number>
  minCost: number | null
  maxCost: number | null
  timesUsed: number
  createdAt: string
  updatedAt: string
}

// Re-export Format from formats lib for compatibility
export type { PokemonFormat as Format } from '@/lib/formats'

export type DraftPhase = 'setup' | 'drafting' | 'auction' | 'completed'

export interface DraftState {
  draft: Draft | null
  teams: Team[]
  participants: Participant[]
  currentAuction: Auction | null
  availablePokemon: Pokemon[]
  pokemonTiers: PokemonTier[]
  wishlistItems: WishlistItem[]
  draftOrder: string[]
  isLoading: boolean
  error: string | null
}

// =====================================================
// LEAGUE SYSTEM TYPES
// =====================================================

export interface League {
  id: string
  draftId: string
  name: string
  leagueType: 'single' | 'split_conference_a' | 'split_conference_b' | 'knockout'
  seasonNumber: number
  status: 'scheduled' | 'active' | 'completed' | 'cancelled'
  startDate: string | null
  endDate: string | null
  currentWeek: number
  totalWeeks: number
  settings: LeagueSettings
  createdAt: string
  updatedAt: string
}

export interface LeagueSettings {
  matchFormat?: 'best_of_1' | 'best_of_3'
  pointsPerWin?: number
  pointsPerDraw?: number
  playoffTeams?: number
  [key: string]: unknown
}

export interface LeagueTeam {
  id: string
  leagueId: string
  teamId: string
  seed: number | null
  createdAt: string
}

export interface Match {
  id: string
  leagueId: string
  weekNumber: number
  matchNumber: number
  homeTeamId: string
  awayTeamId: string
  scheduledDate: string | null
  status: 'scheduled' | 'in_progress' | 'completed' | 'cancelled'
  homeScore: number
  awayScore: number
  /** Games won [home, away] from match_games; only loaded for a result with a winner and no other score. */
  gameWins?: [number, number]
  winnerTeamId: string | null
  battleFormat: string
  youtubeUrl?: string | null
  notes: string | null
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

export interface Standing {
  id: string
  leagueId: string
  teamId: string
  wins: number
  losses: number
  draws: number
  pointsFor: number
  pointsAgainst: number
  pointDifferential: number
  rank: number | null
  currentStreak: string | null
  updatedAt: string
  /**
   * Derived strength of schedule (avg opponent winning %).
   * Computed at read time; not persisted to the standings table.
   * Range: 0.000 - 1.000
   */
  strengthOfSchedule?: number
}

export interface MatchGame {
  id: string
  matchId: string
  gameNumber: number
  winnerTeamId: string | null
  homeTeamScore: number
  awayTeamScore: number
  durationSeconds: number | null
  notes: string | null
  createdAt: string
  completedAt: string | null
}

// ============================================
// POKEMON TRACKING & TRADES
// ============================================

export interface MatchPokemonKO {
  id: string
  matchId: string
  gameNumber: number
  pokemonId: string // Pokemon species ID
  pickId: string | null
  koCount: number // Times this Pokemon fainted in this game
  isDeath: boolean // Reserved for future use
  koDetails: {
    opponentPokemon?: string
    moveUsed?: string
    turnNumber?: number
    damage?: number
    [key: string]: unknown
  } | null
  createdAt: string
  updatedAt: string
}

export interface TeamPokemonStatus {
  id: string
  pickId: string | null
  teamId: string
  leagueId: string
  status: 'alive' | 'fainted' | 'dead'
  totalKos: number
  matchesPlayed: number
  matchesWon: number
  deathMatchId: string | null
  deathDate: string | null
  deathDetails: {
    opponentTeam?: string
    opponentPokemon?: string
    moveUsed?: string
    [key: string]: unknown
  } | null
  notes: string | null
  createdAt: string
  updatedAt: string
}

// Extended League Settings with new features
export interface ExtendedLeagueSettings extends LeagueSettings {
  maxMatchesPerWeek?: number // Limit matches per team per week (default: 1)
  commissionerId?: string // User ID of league commissioner (draft host)
  enableWaivers?: boolean // Allow free agent claims
  maxWaiverClaimsPerSeason?: number // Max claims per team (default: 3)
  waiverPriority?: 'fcfs' | 'inverse_standings' // Claim priority system
  freeAgentPicksAllowed?: number // Max free agent picks allowed post-draft (before first game)
  enableTrades?: boolean // Allow trades between teams
  tradeDeadlineWeek?: number // Week after which trades are disabled
  weeklyTradeDeadline?: boolean // Lock trades on Sunday (match day) each week
  adminOverrideTradeDeadline?: boolean // Admin can bypass trade deadline
  requireCommissionerApproval?: boolean // Require commissioner to approve trades
  tradeVetoHours?: number // Hours the commissioner can veto an accepted trade (0 or absent = no window)
  waiverRunDay?: number // Weekly waiver run, 0 = Sunday (waiverPriority 'inverse_standings' only)
  waiverRunTime?: string // HH:MM in the league's time zone
  /** Where league games are played: picks the primary report action. Absent = 'both'. */
  matchPlatform?: 'showdown' | 'switch' | 'both'
  /** Hold agreed results for the commissioner (results with parser warnings are always held). */
  requireResultApproval?: boolean
  /** Pokemon each coach brings to a game (VGC 4, singles 6). Absent = 4 in doubles formats. */
  bringSize?: number
  /** Showdown KO credit rules (see DEFAULT_KO_RULES). */
  koRules?: Partial<import('@/lib/showdown-replay').KORules>
  /** Extra Showdown replay hosts (psim.us community servers only). */
  replayHosts?: string[]
}

// Match with Pokemon KO stats (for detailed view)
export interface MatchWithKOs extends Match {
  pokemonKOs: MatchPokemonKO[]
  homeTeamDeaths: number // Count of permanent deaths for home team
  awayTeamDeaths: number
}

// Waiver Wire
export interface WaiverClaim {
  id: string
  leagueId: string
  teamId: string
  claimedPokemonId: string
  claimedPokemonName: string
  droppedPickId: string | null
  status: 'pending' | 'approved' | 'completed' | 'rejected' | 'cancelled'
  waiverPriority: number | null
  claimedAt: string
  processedAt: string | null
  notes: string | null
  createdAt: string
}

// Team with Pokemon status (for league roster view)
export interface TeamWithPokemonStatus extends Team {
  pokemonStatuses: TeamPokemonStatus[]
  alivePokemon: number
  deadPokemon: number
}

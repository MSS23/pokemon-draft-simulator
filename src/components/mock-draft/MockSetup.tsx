'use client'

import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DEFAULT_FORMAT, POKEMON_FORMATS } from '@/lib/formats'
import { MOCK_LIMITS, newSeed, type BotDifficulty, type MockDraftConfig, type MockDraftType } from '@/lib/mock-draft/engine'
import { minimumFillBudget, suggestedBudget } from '@/lib/seo/format-content'
import { PRACTICE_TEAMS } from '@/lib/mock-draft/slot'
import { cn } from '@/lib/utils'

export const MOCK_DEFAULTS = {
  formatId: DEFAULT_FORMAT,
  draftType: 'points' as MockDraftType,
  teams: PRACTICE_TEAMS,
  rosterSize: 8,
  budget: 100,
  timerSeconds: 0,
  difficulty: 'normal' as BotDifficulty,
}

const TIMERS = [
  { value: 0, label: 'Off' },
  { value: 30, label: '30s' },
  { value: 60, label: '60s' },
]

interface MockSetupProps {
  initialSeat?: string
  onStart: (config: MockDraftConfig) => void
  /** Costs of the chosen format's pool, once loaded: drive the default budget. */
  poolCosts?: number[] | null
  /** Controlled format (the parent loads its pool); uncontrolled when omitted. */
  formatId?: string
  onFormatChange?: (formatId: string) => void
  busy?: boolean
  error?: string | null
}

function Segmented<T extends string | number>({ label, value, options, onChange }: {
  label: string
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (value: T) => void
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div role="radiogroup" aria-label={label} className="flex rounded-xl border p-1 gap-1">
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={value === o.value}
            onClick={() => onChange(o.value)}
            className={cn(
              'min-h-11 flex-1 rounded-lg px-1 py-1.5 sm:px-3 text-sm transition-colors',
              value === o.value ? 'bg-primary text-primary-foreground' : 'hover:bg-muted',
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

const clamp = (n: number, r: { min: number; max: number }) => Math.min(r.max, Math.max(r.min, Math.round(n) || r.min))

export function MockSetup({ initialSeat = 'random', onStart, poolCosts = null, formatId: controlledFormat, onFormatChange, busy = false, error }: MockSetupProps) {
  const [localFormat, setLocalFormat] = useState(MOCK_DEFAULTS.formatId)
  const formatId = controlledFormat ?? localFormat
  const [draftType, setDraftType] = useState<MockDraftType>(MOCK_DEFAULTS.draftType)
  const [teams, setTeams] = useState(String(MOCK_DEFAULTS.teams))
  const [rosterSize, setRosterSize] = useState(String(MOCK_DEFAULTS.rosterSize))
  // Until the user types a budget it follows the suggested value for the pool.
  const [budgetInput, setBudgetInput] = useState<string | null>(null)
  const [timerSeconds, setTimerSeconds] = useState(MOCK_DEFAULTS.timerSeconds)
  const [difficulty, setDifficulty] = useState<BotDifficulty>(MOCK_DEFAULTS.difficulty)
  const [seat, setSeat] = useState(initialSeat)

  const formats = useMemo(() => POKEMON_FORMATS.filter((f) => f.category !== 'custom'), [])
  const teamCount = clamp(Number(teams), MOCK_LIMITS.teams)
  const rosterCount = clamp(Number(rosterSize), MOCK_LIMITS.rosterSize)
  const selectedSeat = seat === 'random' ? seat : String(Math.min(Number(seat), teamCount))
  const suggested = poolCosts ? suggestedBudget(poolCosts, teamCount, rosterCount) : null
  const budget = budgetInput ?? String(suggested ?? MOCK_DEFAULTS.budget)
  const minBudget = poolCosts ? minimumFillBudget(poolCosts, teamCount, rosterCount) : Infinity
  const belowMin = budgetInput != null && Number.isFinite(minBudget) && Number(budgetInput) < minBudget

  const start = () => {
    onStart({
      formatId,
      draftType,
      teams: teamCount,
      rosterSize: rosterCount,
      budget: clamp(Number(budget), MOCK_LIMITS.budget),
      userSeat: selectedSeat === 'random' ? 'random' : Number(selectedSeat) - 1,
      seed: newSeed(),
      difficulty,
      timerSeconds,
    })
  }

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>Mock draft vs bots</CardTitle>
        <CardDescription>
          Practise a full snake draft in a few minutes. No account needed, and nothing is saved to our servers.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-1.5">
          <Label htmlFor="mock-format">Format</Label>
          <Select name="format" value={formatId} onValueChange={(id) => { setLocalFormat(id); setBudgetInput(null); onFormatChange?.(id) }}>
            <SelectTrigger id="mock-format" className="h-auto min-h-11 whitespace-normal text-left [&>span]:line-clamp-2"><SelectValue /></SelectTrigger>
            <SelectContent>
              {formats.map((f) => <SelectItem key={f.id} value={f.id}>{f.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>

        <Segmented
          label="Draft type"
          value={draftType}
          onChange={setDraftType}
          options={[{ value: 'points', label: 'Points' }, { value: 'tiered', label: 'Tiered' }]}
        />

        <div className="grid grid-cols-[2fr_3fr] items-end gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="mock-teams">Teams <span className="whitespace-nowrap">({MOCK_LIMITS.teams.min}-{MOCK_LIMITS.teams.max})</span></Label>
            <Input id="mock-teams" name="teams" className="h-11 md:h-11 text-base md:text-sm" type="number" inputMode="numeric" min={MOCK_LIMITS.teams.min} max={MOCK_LIMITS.teams.max}
              value={teams} onChange={(e) => setTeams(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="mock-roster">Pokémon per team <span className="whitespace-nowrap">({MOCK_LIMITS.rosterSize.min}-{MOCK_LIMITS.rosterSize.max})</span></Label>
            <Input id="mock-roster" name="rosterSize" className="h-11 md:h-11 text-base md:text-sm" type="number" inputMode="numeric" min={MOCK_LIMITS.rosterSize.min} max={MOCK_LIMITS.rosterSize.max}
              value={rosterSize} onChange={(e) => setRosterSize(e.target.value)} />
          </div>
        </div>

        {draftType === 'points' && (
          <div className="space-y-1.5">
            <Label htmlFor="mock-budget">Budget per team</Label>
            <Input id="mock-budget" name="budget" className="h-11 md:h-11 text-base md:text-sm" type="number" inputMode="numeric" min={MOCK_LIMITS.budget.min} max={MOCK_LIMITS.budget.max}
              value={budget} onChange={(e) => setBudgetInput(e.target.value)} />
            {belowMin && (
              <p className="text-xs text-muted-foreground">
                Below {minBudget} points some rosters cannot fill, so the mock will start at {minBudget}.
              </p>
            )}
          </div>
        )}

        <Segmented label="Pick timer" value={timerSeconds} onChange={setTimerSeconds} options={TIMERS} />
        <Segmented
          label="Bots"
          value={difficulty}
          onChange={setDifficulty}
          options={[{ value: 'normal', label: 'Normal' }, { value: 'easy', label: 'Easy' }]}
        />

        <div className="space-y-1.5">
          <Label htmlFor="mock-seat">Your draft slot</Label>
          <Select name="seat" value={selectedSeat} onValueChange={setSeat}>
            <SelectTrigger id="mock-seat" className="h-11"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="random">Random</SelectItem>
              {Array.from({ length: teamCount }, (_, i) => (
                <SelectItem key={i} value={String(i + 1)}>Pick {i + 1}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

        <Button className="w-full" size="lg" onClick={start} disabled={busy}>
          {busy ? 'Loading Pokémon…' : 'Start mock draft'}
        </Button>
      </CardContent>
    </Card>
  )
}

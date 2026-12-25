'use client'

import { useMemo, useState } from 'react'
import { ArrowLeftRight, Calculator } from 'lucide-react'
import { CalcConditions } from './CalcConditions'
import { battleConditions, updateBattle, type BattleState } from '@/lib/prep/battle-conditions'
import { CalcItem } from './CalcItem'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatPokemonName, TYPE_COLORS } from '@/utils/pokemon'
import {
  damageRange, hasStats,
  type MatchupMon, type MatchupMonWithStats, type MatchupTeams, type MoveCategory,
} from '@/lib/matchup-calc'

const MOVE_TYPES = Object.keys(TYPE_COLORS)

function MonSelect({ id, value, options, onChange }: {
  id: string
  value: string
  options: MatchupMonWithStats[]
  onChange: (pickId: string) => void
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id}><SelectValue /></SelectTrigger>
      <SelectContent>
        {options.map(mon => (
          <SelectItem key={mon.pickId} value={mon.pickId}>{formatPokemonName(mon.name)}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Attacker from one team, defender from the other, one custom move. */
export function MatchupDamageCalc({ mons, teams }: { mons: MatchupMon[]; teams: MatchupTeams }) {
  const [attackingSide, setAttackingSide] = useState<MatchupMon['side']>('home')
  const [attackerId, setAttackerId] = useState<string | null>(null)
  const [defenderId, setDefenderId] = useState<string | null>(null)
  const [items, setItems] = useState<Record<string, string>>({})
  const [battle, setBattle] = useState<BattleState>({})
  const [doubles, setDoubles] = useState(false)
  const [power, setPower] = useState('80')
  const [category, setCategory] = useState<MoveCategory>('Physical')
  // null = follow the attacker's first type (a STAB move).
  const [moveType, setMoveType] = useState<string | null>(null)
  const [maxOffence, setMaxOffence] = useState(true)
  const [maxBulk, setMaxBulk] = useState(false)

  const usable = useMemo(() => mons.filter(hasStats), [mons])
  const attackers = usable.filter(m => m.side === attackingSide)
  const defenders = usable.filter(m => m.side !== attackingSide)
  const attacker = attackers.find(m => m.pickId === attackerId) ?? attackers[0]
  const defender = defenders.find(m => m.pickId === defenderId) ?? defenders[0]
  const defendingSide = attackingSide === 'home' ? 'away' : 'home'

  // The calculator needs one Pokemon with stats on each team.
  const hasBoth = usable.some(m => m.side === 'home') && usable.some(m => m.side === 'away')
  const type = moveType ?? attacker?.types[0] ?? 'normal'

  const result = useMemo(() => {
    if (!attacker || !defender) return null
    return damageRange({
      ...battleConditions(battle, attacker.pickId, defendingSide, { gen: 9, doubles }),
      doubles,
      attacker: { ...attacker, item: items[attacker.pickId] },
      defender: { ...defender, item: items[defender.pickId] },
      power: Number(power), category, moveType: type, maxOffence, maxBulk,
    })
  }, [attacker, defender, items, battle, defendingSide, doubles, power, category, type, maxOffence, maxBulk])

  if (!hasBoth || !attacker || !defender) return null

  const changeDoubles = (enabled: boolean) => {
    setDoubles(enabled)
    if (!enabled) setBattle(prev => ({
      ...prev,
      attackers: Object.fromEntries(Object.entries(prev.attackers ?? {}).map(([id, effects]) =>
        [id, { ...effects, helpingHand: false }])),
    }))
  }

  const swap = () => {
    setAttackingSide(defendingSide)
    setAttackerId(defender.pickId)
    setDefenderId(attacker.pickId)
    setMoveType(null)
  }

  const isStab = attacker.types.includes(type)
  const verdict = !result || result.max === 0
    ? 'No damage'
    : result.minPercent >= 100
      ? 'Guaranteed OHKO'
      : result.maxPercent >= 100
        ? 'Possible OHKO'
        : result.minPercent >= 50
          ? 'Guaranteed 2HKO'
          : result.maxPercent >= 50
            ? 'Possible 2HKO'
            : null

  return (
    <Card className="mb-6">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Calculator className="h-4 w-4" />
          Damage Calculator
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-3 sm:items-end">
          <div className="space-y-1.5 min-w-0">
            <Label htmlFor="calc-attacker">Attacker ({teams[attackingSide].name})</Label>
            <MonSelect id="calc-attacker" value={attacker.pickId} options={attackers} onChange={id => { setAttackerId(id); setMoveType(null) }} />
            <CalcItem label="Attacker" gen={9} value={items[attacker.pickId] ?? ''}
              onChange={value => setItems(prev => ({ ...prev, [attacker.pickId]: value }))} />
          </div>
          <Button type="button" variant="outline" size="sm" onClick={swap} className="h-10 justify-self-start sm:justify-self-auto">
            <ArrowLeftRight className="h-4 w-4" />
            Swap sides
          </Button>
          <div className="space-y-1.5 min-w-0">
            <Label htmlFor="calc-defender">Defender ({teams[defendingSide].name})</Label>
            <MonSelect id="calc-defender" value={defender.pickId} options={defenders} onChange={setDefenderId} />
            <CalcItem label="Defender" gen={9} value={items[defender.pickId] ?? ''}
              onChange={value => setItems(prev => ({ ...prev, [defender.pickId]: value }))} />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="calc-power">Move power</Label>
            <Input
              id="calc-power"
              type="number"
              inputMode="numeric"
              min={0}
              max={300}
              value={power}
              onChange={e => setPower(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="calc-category">Category</Label>
            <Select value={category} onValueChange={v => setCategory(v as MoveCategory)}>
              <SelectTrigger id="calc-category"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="Physical">Physical</SelectItem>
                <SelectItem value="Special">Special</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="calc-type">Move type</Label>
            <Select value={type} onValueChange={setMoveType}>
              <SelectTrigger id="calc-type" className="capitalize"><SelectValue /></SelectTrigger>
              <SelectContent>
                {MOVE_TYPES.map(t => (
                  <SelectItem key={t} value={t} className="capitalize">{t}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="col-span-2 sm:col-span-1 space-y-1.5">
            <Label htmlFor="calc-offence">Attacker EVs</Label>
            <Select value={maxOffence ? 'max' : 'none'} onValueChange={v => setMaxOffence(v === 'max')}>
              <SelectTrigger id="calc-offence"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="max">Max offence (252, + nature)</SelectItem>
                <SelectItem value="none">Uninvested (0, neutral)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="col-span-2 sm:col-span-1 space-y-1.5">
            <Label htmlFor="calc-bulk">Defender EVs</Label>
            <Select value={maxBulk ? 'max' : 'none'} onValueChange={v => setMaxBulk(v === 'max')}>
              <SelectTrigger id="calc-bulk"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Uninvested (0, neutral)</SelectItem>
                <SelectItem value="max">Max bulk (252 HP, 252 Def/SpD, + nature)</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <CalcConditions gen={9} doubles={doubles} onDoublesChange={changeDoubles}
          value={battleConditions(battle, attacker.pickId, defendingSide, { gen: 9, doubles })}
          onChange={next => setBattle(prev => updateBattle(prev, attacker.pickId, defendingSide, next))} />
        {result && (
          <div className="rounded-lg border border-border bg-muted/50 p-4" aria-live="polite">
            <div className="text-2xl font-bold tabular-nums text-foreground">
              {result.minPercent}% - {result.maxPercent}%
            </div>
            <div className="text-sm text-muted-foreground">
              {result.min}-{result.max} of {result.defenderHp} HP
              {verdict && <span className="font-semibold text-foreground"> &middot; {verdict}</span>}
            </div>
            <div className="mt-1 text-sm text-foreground">
              {formatPokemonName(attacker.name)} into {formatPokemonName(defender.name)}
              {' '}with a {power || 0} power {category.toLowerCase()} <span className="capitalize">{type}</span> move
              {isStab ? ' (STAB)' : ''}.
            </div>
          </div>
        )}

        <p className="text-xs text-muted-foreground">
          Level 50, 31 IVs, one target. This estimate excludes abilities, weather, stat changes and spread damage.
        </p>
      </CardContent>
    </Card>
  )
}

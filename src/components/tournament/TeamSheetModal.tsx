'use client'

import { useState, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog'
import { TeamSheetService, type TeamSheetPokemon, type TeamSheet } from '@/lib/teamsheet-service'
import { parsePokePaste } from '@/lib/pokepaste-parser'
import { notify } from '@/lib/notifications'
import { friendlyError } from '@/lib/friendly-error'
import { Loader2, Plus, Trash2, ClipboardPaste } from 'lucide-react'

const EMPTY_MON: TeamSheetPokemon = { name: '', item: '', ability: '', teraType: '', moves: ['', '', '', ''] }

const TERA_TYPES = [
  'Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison',
  'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel', 'Fairy', 'Stellar',
]

interface Props {
  isOpen: boolean
  onClose: () => void
  draftId: string
  teamId: string
  existingSheet?: TeamSheet | null
  onSubmitted: () => void
}

export function TeamSheetModal({ isOpen, onClose, draftId, teamId, existingSheet, onSubmitted }: Props) {
  const [team, setTeam] = useState<TeamSheetPokemon[]>(
    existingSheet && existingSheet.length > 0
      ? existingSheet.map(m => ({ ...m, moves: [...m.moves] as [string, string, string, string] }))
      : [{ ...EMPTY_MON, moves: ['', '', '', ''] }]
  )
  const [isSaving, setIsSaving] = useState(false)
  const [importText, setImportText] = useState('')
  const [showImport, setShowImport] = useState(false)

  const updateMon = useCallback((idx: number, field: keyof TeamSheetPokemon, value: string) => {
    setTeam(prev => prev.map((mon, i) => {
      if (i !== idx) return mon
      return { ...mon, [field]: value }
    }))
  }, [])

  const updateMove = useCallback((monIdx: number, moveIdx: number, value: string) => {
    setTeam(prev => prev.map((mon, i) => {
      if (i !== monIdx) return mon
      const moves = [...mon.moves] as [string, string, string, string]
      moves[moveIdx] = value
      return { ...mon, moves }
    }))
  }, [])

  const addMon = useCallback(() => {
    if (team.length >= 6) return
    setTeam(prev => [...prev, { ...EMPTY_MON, moves: ['', '', '', ''] }])
  }, [team.length])

  const removeMon = useCallback((idx: number) => {
    if (team.length <= 1) return
    setTeam(prev => prev.filter((_, i) => i !== idx))
  }, [team.length])

  const handleImportPaste = useCallback(() => {
    if (!importText.trim()) return
    const parsed = parsePokepaste(importText)
    if (parsed.length > 0) {
      setTeam(parsed.slice(0, 6))
      setShowImport(false)
      setImportText('')
      notify.success('Imported', `${parsed.length} Pokemon loaded`)
    } else {
      notify.error('Parse Error', 'Could not parse the paste. Check the format.')
    }
  }, [importText])

  const handleSubmit = useCallback(async () => {
    const filledTeam = team.filter(m => m.name.trim())
    if (filledTeam.length === 0) {
      notify.error('Empty Team', 'Add at least 1 Pokemon')
      return
    }
    setIsSaving(true)
    try {
      await TeamSheetService.submitTeamSheet(draftId, teamId, filledTeam)
      notify.success('Team Sheet Submitted!', `${filledTeam.length} Pokemon registered`)
      onSubmitted()
      onClose()
    } catch (err) {
      notify.error('Failed', friendlyError(err, 'Could not save team sheet'))
    } finally {
      setIsSaving(false)
    }
  }, [team, draftId, teamId, onSubmitted, onClose])

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent aria-describedby={undefined} className="max-w-2xl max-h-[90dvh] overflow-y-auto p-4 sm:p-6 [&_button]:min-h-11">
        <DialogHeader>
          <DialogTitle>Submit Team Sheet</DialogTitle>
        </DialogHeader>

        {(showImport || team.some(mon => mon.evs || mon.ivs || mon.nature)) && (
          <div id="team-spread-notice" className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
            Anyone with access to room data may be able to read imported stats. Remove SPs, EVs, IVs and natures before submitting to keep them private.
            {!showImport && (
              <Button type="button" variant="outline" className="mt-2 w-full" onClick={() => setTeam(prev =>
                prev.map(({ name, item, ability, teraType, moves, level }) => ({ name, item, ability, teraType, moves, level }))
              )}>
                Remove private stats
              </Button>
            )}
          </div>
        )}

        {/* Import from Pokepaste */}
        {showImport ? (
          <div className="space-y-2 p-3 bg-muted/50 rounded-lg">
            <Label htmlFor="team-paste" className="text-xs">Paste a Pokepaste / Showdown export</Label>
            <textarea
              id="team-paste"
              aria-describedby="team-spread-notice"
              className="w-full h-32 text-base sm:text-sm font-mono p-2 border rounded bg-background resize-none"
              value={importText}
              onChange={e => setImportText(e.target.value)}
              placeholder={`Incineroar @ Assault Vest\nAbility: Intimidate\nTera Type: Ghost\n- Fake Out\n- Flare Blitz\n- Knock Off\n- U-turn`}
            />
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowImport(false)}>Cancel</Button>
              <Button size="sm" onClick={handleImportPaste}>Import</Button>
            </div>
          </div>
        ) : (
          <Button size="sm" variant="outline" className="w-full sm:w-fit" onClick={() => setShowImport(true)}>
            <ClipboardPaste className="h-3.5 w-3.5 mr-1.5" />Import from Pokepaste
          </Button>
        )}

        {/* Pokemon list */}
        <div className="space-y-4">
          {team.map((mon, idx) => (
            <div key={idx} className="border rounded-lg p-3 space-y-3 relative">
              <div className="flex items-center justify-between">
                <Badge variant="outline" className="text-xs">{idx + 1}/6</Badge>
                <Button variant="ghost" size="icon" aria-label="Remove Pokemon" className="h-11 w-11" onClick={() => removeMon(idx)} disabled={team.length <= 1}>
                  <Trash2 className="h-3 w-3" />
                </Button>
              </div>

              {/* Row 1: Name + Item */}
              <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2">
                <div>
                  <Label htmlFor={`sheet-${idx}-name`} className="text-xs text-muted-foreground">Pokemon</Label>
                  <Input id={`sheet-${idx}-name`} value={mon.name} onChange={e => updateMon(idx, 'name', e.target.value)} placeholder="Incineroar" className="min-w-0 min-h-11 px-2" />
                </div>
                <div>
                  <Label htmlFor={`sheet-${idx}-item`} className="text-xs text-muted-foreground">Item</Label>
                  <Input id={`sheet-${idx}-item`} value={mon.item} onChange={e => updateMon(idx, 'item', e.target.value)} placeholder="Assault Vest" className="min-w-0 min-h-11 px-2" />
                </div>
              </div>

              {/* Row 2: Ability + Tera */}
              <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2">
                <div>
                  <Label htmlFor={`sheet-${idx}-ability`} className="text-xs text-muted-foreground">Ability</Label>
                  <Input id={`sheet-${idx}-ability`} value={mon.ability} onChange={e => updateMon(idx, 'ability', e.target.value)} placeholder="Intimidate" className="min-w-0 min-h-11 px-2" />
                </div>
                <div>
                  <Label htmlFor={`sheet-${idx}-teraType`} className="text-xs text-muted-foreground">Tera Type</Label>
                  <select
                    id={`sheet-${idx}-teraType`}
                    value={mon.teraType}
                    onChange={e => updateMon(idx, 'teraType', e.target.value)}
                    className="w-full min-w-0 min-h-11 border rounded-md px-2 bg-background"
                  >
                    <option value="">Select...</option>
                    {TERA_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
              </div>

              {/* Moves */}
              <div>
                <p className="mb-1 text-xs text-muted-foreground">Moves</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {mon.moves.map((move, mi) => (
                    <Input key={mi} aria-label={`Pokémon ${idx + 1} move ${mi + 1}`} value={move} onChange={e => updateMove(idx, mi, e.target.value)} placeholder={`Move ${mi + 1}`} className="min-w-0 min-h-11 px-2" />
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>

        {team.length < 6 && (
          <Button variant="outline" size="sm" onClick={addMon} className="w-full">
            <Plus className="h-3.5 w-3.5 mr-1" />Add Pokemon ({team.length}/6)
          </Button>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={handleSubmit} disabled={isSaving || team.every(m => !m.name.trim())}>
            {isSaving ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Saving...</> : 'Submit Team Sheet'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Parse a Pokepaste/Showdown export into TeamSheetPokemon[].
 * Delegates to the shared parser (src/lib/pokepaste-parser.ts), which handles
 * "Nickname (Species) (F)", gender markers, and "=== [format] ===" headers —
 * the duplicated parser this replaced returned "F" as the species name.
 */
function parsePokepaste(text: string): TeamSheetPokemon[] {
  const toStats = (
    src: Record<string, number>,
    defaultVal: number
  ): { hp: number; atk: number; def: number; spa: number; spd: number; spe: number } => ({
    hp: src.hp ?? defaultVal,
    atk: src.atk ?? defaultVal,
    def: src.def ?? defaultVal,
    spa: src.spa ?? defaultVal,
    spd: src.spd ?? defaultVal,
    spe: src.spe ?? defaultVal,
  })

  return parsePokePaste(text).map(set => ({
    name: set.name,
    item: set.item ?? '',
    ability: set.ability ?? '',
    teraType: set.teraType ?? '',
    moves: [
      set.moves[0] ?? '',
      set.moves[1] ?? '',
      set.moves[2] ?? '',
      set.moves[3] ?? '',
    ] as [string, string, string, string],
    nature: set.nature,
    statSystem: set.statSystem,
    evs: Object.keys(set.evs).length > 0 ? toStats(set.evs, 0) : undefined,
    ivs: Object.keys(set.ivs).length > 0 ? toStats(set.ivs, 31) : undefined,
    level: set.level ?? 50,
  }))
}

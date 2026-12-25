'use client'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { TeamSheetService, type TeamSheet } from '@/lib/teamsheet-service'
import { formatIVs, formatSpread } from '@/lib/pokepaste-parser'
import { notify } from '@/lib/notifications'
import { Copy, Check } from 'lucide-react'
import { useState } from 'react'

const TERA_COLORS: Record<string, string> = {
  Normal: 'bg-gray-400 text-gray-900', Fire: 'bg-red-500 text-white', Water: 'bg-blue-500 text-white', Electric: 'bg-yellow-400 text-gray-900',
  Grass: 'bg-green-500 text-gray-900', Ice: 'bg-cyan-400 text-gray-900', Fighting: 'bg-orange-600 text-white', Poison: 'bg-purple-500 text-white',
  Ground: 'bg-amber-600 text-gray-900', Flying: 'bg-indigo-400 text-gray-900', Psychic: 'bg-pink-500 text-white', Bug: 'bg-lime-500 text-gray-900',
  Rock: 'bg-stone-500 text-white', Ghost: 'bg-violet-600 text-white', Dragon: 'bg-indigo-600 text-white', Dark: 'bg-zinc-700 text-white',
  Steel: 'bg-slate-400 text-gray-900', Fairy: 'bg-pink-400 text-gray-900', Stellar: 'bg-gradient-to-r from-blue-400 to-purple-400 text-white',
}

interface TeamSheetViewProps {
  isOpen: boolean
  onClose: () => void
  playerName: string
  sheet: TeamSheet
  isOwner?: boolean
}

export function TeamSheetView({ isOpen, onClose, playerName, sheet, isOwner = false }: TeamSheetViewProps) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    const text = TeamSheetService.toPokepaste(sheet, isOwner)
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      notify.success('Copied', 'Team sheet copied to clipboard')
      setTimeout(() => setCopied(false), 2000)
    } catch {
      notify.error('Could not copy team', 'Allow clipboard access in your browser and try again.')
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent aria-describedby={undefined} className="max-w-lg max-h-[90dvh] overflow-y-auto [overflow-wrap:anywhere]">
        <DialogHeader className="pr-8 text-left">
          <div className="flex flex-wrap gap-2 items-center justify-between">
            <DialogTitle>{playerName}&apos;s Team</DialogTitle>
            <Button variant="ghost" size="sm" onClick={handleCopy} className="min-h-11 text-sm">
              {copied ? <Check className="h-3.5 w-3.5 text-green-500" /> : <Copy className="h-3.5 w-3.5 mr-1" />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </DialogHeader>

        <div className="space-y-3">
          {sheet.map((mon, i) => (
            <Card key={i} className="overflow-hidden">
              <CardContent className="p-3 space-y-2">
                {/* Name + Item */}
                <div className="flex flex-wrap gap-2 items-center justify-between">
                  <span className="font-semibold text-sm">{mon.name}</span>
                  {mon.item && (
                    <Badge variant="outline" className="max-w-full whitespace-normal text-xs">{mon.item}</Badge>
                  )}
                </div>

                {/* Ability + Tera */}
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-muted-foreground">
                    <span className="font-medium text-foreground">{mon.ability}</span>
                  </span>
                  {mon.teraType && (
                    <Badge className={`text-[10px] ${TERA_COLORS[mon.teraType] || 'bg-gray-500 text-white'}`}>
                      Tera {mon.teraType}
                    </Badge>
                  )}
                </div>

                {isOwner && (mon.evs || mon.nature || mon.ivs) && (
                  <div className="text-xs text-muted-foreground space-y-0.5 border-t pt-1.5 mt-1">
                    {mon.evs && <p>{formatSpread({ evs: mon.evs, statSystem: mon.statSystem })}</p>}
                    {mon.nature && <p><span className="font-medium text-foreground">{mon.nature}</span> Nature</p>}
                    {mon.ivs && formatIVs(mon.ivs) && <p>IVs: {formatIVs(mon.ivs)}</p>}
                  </div>
                )}

                {/* Moves */}
                <div className="grid grid-cols-2 gap-1">
                  {mon.moves.filter(m => m.trim()).map((move, mi) => (
                    <div key={mi} className="text-xs px-2 py-1 bg-muted/50 rounded">
                      {move}
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** Inline sprites row showing just Pokemon names for the standings table */
export function TeamSheetSprites({ sheet, onClick }: { sheet: TeamSheet; onClick?: () => void }) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-1 hover:opacity-80 transition-opacity"
      title="View team sheet"
    >
      {sheet.slice(0, 6).map((mon, i) => (
        <span
          key={i}
          className="inline-block px-1.5 py-0.5 bg-muted/60 rounded text-[10px] font-medium truncate max-w-[70px]"
          title={mon.name}
        >
          {mon.name}
        </span>
      ))}
    </button>
  )
}

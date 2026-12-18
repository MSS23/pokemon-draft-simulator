'use client'

import { createPortal } from 'react-dom'
import { useState, useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { getPokemonAnimatedUrl, formatPokemonName, advancePokemonImage } from '@/utils/pokemon'
import { TEAM_COLORS, buildTeamColorMap } from '@/utils/team-colors'

interface RecapPick {
  id: string
  team_id: string
  team_name: string
  user_name: string
  pokemon_id: string
  pokemon_name: string
  cost: number
  pick_order: number
  round: number
}

interface DraftRecapAnimationProps {
  picks: RecapPick[]
  teams: Array<{ id: string; name: string; draftOrder: number }>
  draftName: string
  onClose: () => void
}

export function DraftRecapAnimation({ picks, teams, draftName, onClose }: DraftRecapAnimationProps) {
  const [phase, setPhase] = useState<'intro' | 'picks' | 'outro'>('intro')
  const [currentIdx, setCurrentIdx] = useState(-1)
  const [showPick, setShowPick] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const sortedPicks = [...picks].sort((a, b) => a.pick_order - b.pick_order)
  const teamColorMap = buildTeamColorMap(
    [...teams].sort((a, b) => a.draftOrder - b.draftOrder).map(t => t.id)
  )

  const currentPick = currentIdx >= 0 && currentIdx < sortedPicks.length
    ? sortedPicks[currentIdx]
    : null

  // Animation sequence - intro phase
  useEffect(() => {
    if (phase === 'intro') {
      timerRef.current = setTimeout(() => {
        setPhase('picks')
        setCurrentIdx(0)
      }, 2000)
    }
    return () => { if (timerRef.current) clearTimeout(timerRef.current) }
  }, [phase])

  // Animation sequence - picks phase
  useEffect(() => {
    if (phase !== 'picks' || currentIdx < 0) return

    if (currentIdx >= sortedPicks.length) {
      setPhase('outro')
      return
    }

    // Show pick with animation
    setShowPick(false)
    timerRef.current = setTimeout(() => {
      setShowPick(true)
      // Move to next after delay
      timerRef.current = setTimeout(() => {
        setCurrentIdx(prev => prev + 1)
      }, 1800)
    }, 200)

    return () => { if (timerRef.current) clearTimeout(timerRef.current) }
  }, [phase, currentIdx, sortedPicks.length])

  // Handle escape key
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onClose])

  const colors = currentPick ? teamColorMap.get(currentPick.team_id) : null

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Draft recap" className="fixed inset-0 z-[100] bg-slate-950 flex flex-col items-center overflow-y-auto px-4 py-14 [&>div:not(.absolute)]:my-auto [&>div:not(.absolute)]:shrink-0 [overflow-wrap:anywhere]">
      {/* Close button */}
      <button
        onClick={onClose}
        className="fixed top-3 right-3 p-3 rounded-full bg-slate-950 z-50 text-white/60 hover:text-white transition-colors"
        aria-label="Close recap animation"
      >
        <X className="h-6 w-6" />
      </button>

      {/* Background pulse */}
      {currentPick && (
        <div
          className={cn(
            'absolute inset-0 transition-opacity duration-500',
            showPick ? 'opacity-100' : 'opacity-0'
          )}
          style={{
            background: `radial-gradient(circle at center, ${colors?.hex || '#dc2855'}15 0%, transparent 70%)`
          }}
        />
      )}

      {/* Intro */}
      {phase === 'intro' && (
        <div className="max-w-full text-center animate-in fade-in zoom-in duration-700">
          <div className="text-slate-300 text-sm uppercase tracking-[0.3em] mb-4">Draft Recap</div>
          <h1 className="text-white text-4xl sm:text-6xl font-bold">{draftName}</h1>
          <div className="text-white/50 text-sm mt-4">
            {sortedPicks.length} picks &middot; {teams.length} teams
          </div>
        </div>
      )}

      {/* Pick reveal */}
      {phase === 'picks' && currentPick && (
        <div className="text-center relative w-full max-w-lg">
          {/* Pick number */}
          <div className={cn(
            'text-slate-300 font-semibold tabular-nums text-sm uppercase tracking-wider mb-4 transition-all duration-300',
            showPick ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
          )}>
            Pick #{currentPick.pick_order} &middot; Round {currentPick.round}
          </div>

          {/* Pokemon image */}
          <div className={cn(
            'grid place-items-center mx-auto h-[clamp(112px,30svh,224px)] rounded-3xl bg-white/[0.035] ring-1 ring-inset ring-white/10 transition-opacity duration-300',
            showPick ? 'opacity-100' : 'opacity-0'
          )}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={currentPick.id}
              src={getPokemonAnimatedUrl(currentPick.pokemon_id, currentPick.pokemon_name)}
              alt={currentPick.pokemon_name}
              className="block max-h-[clamp(96px,26svh,200px)] max-w-[90%] object-contain"
              onLoad={({ currentTarget: img }) => {
                // Preserve native pixel geometry. Large artwork uses the browser’s smooth downsampling.
                const gif = img.src.endsWith('.gif')
                const scale = gif && Math.max(img.naturalWidth, img.naturalHeight) <= 100 ? 2 : 1
                img.style.width = (img.naturalWidth * scale) + 'px'
                img.style.imageRendering = scale === 2 ? 'pixelated' : 'auto'
              }}
              onError={(e) => { advancePokemonImage(e.currentTarget, currentPick.pokemon_id, currentPick.pokemon_name) }}
            />
          </div>

          {/* Pokemon name */}
          <div className={cn(
            'mt-5 min-h-36 transition-opacity duration-300',
            showPick ? 'opacity-100' : 'opacity-0'
          )}>
            <h2 className="text-white text-3xl sm:text-4xl font-bold tracking-tight">
              {formatPokemonName(currentPick.pokemon_name)}
            </h2>
            <div className="mt-3 flex items-center justify-center gap-3">
              <span className="text-base font-semibold text-white">
                {currentPick.team_name}
              </span>
              <Badge className="text-sm px-3 py-0.5">{currentPick.cost} pts</Badge>
            </div>
            <div className="text-slate-300 text-sm mt-1">
              {currentPick.user_name}
            </div>
          </div>

          {/* Progress bar */}
          <div className="mx-auto mt-5 w-48">
            <div className="h-0.5 bg-white/10 rounded-full overflow-hidden">
              <div
                className="h-full bg-white/40 rounded-full transition-all duration-300"
                style={{ width: `${((currentIdx + 1) / sortedPicks.length) * 100}%` }}
              />
            </div>
            <div className="text-slate-300 text-xs mt-1 text-center">
              {currentIdx + 1} / {sortedPicks.length}
            </div>
          </div>
        </div>
      )}

      {/* Outro */}
      {phase === 'outro' && (
        <div className="text-center animate-in fade-in zoom-in duration-700">
          <div className="text-slate-300 text-sm uppercase tracking-[0.3em] mb-4">Draft Complete</div>
          <h1 className="text-white text-3xl sm:text-5xl font-bold mb-8">{draftName}</h1>
          <div className="flex flex-wrap justify-center gap-4 mb-8 max-w-xl">
            {teams.sort((a, b) => a.draftOrder - b.draftOrder).map(team => {
              const teamPicks = sortedPicks.filter(p => p.team_id === team.id)
              const c = teamColorMap.get(team.id) || TEAM_COLORS[0]
              return (
                <div key={team.id} className="text-center">
                  <div className="text-sm font-semibold" style={{ color: c.hex }}>
                    {team.name}
                  </div>
                  <div className="flex flex-wrap justify-center gap-1 mt-1">
                    {teamPicks.map(p => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        key={p.id}
                        src={getPokemonAnimatedUrl(p.pokemon_id, p.pokemon_name)}
                        alt={p.pokemon_name}
                        className="w-8 h-8 object-contain"
                        onError={(e) => { advancePokemonImage(e.currentTarget, p.pokemon_id, p.pokemon_name) }}
                      />
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
          <Button onClick={onClose} variant="outline" className="bg-transparent text-white border-white/20 hover:bg-white/10">
            Close
          </Button>
        </div>
      )}
    </div>,
    document.body
  )
}

'use client'

import React, { useCallback, useRef, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Pokemon } from '@/types'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Sparkles, Zap, Crown, AlertTriangle, Loader2 } from 'lucide-react'
import { usePokemonImage } from '@/hooks/usePokemonImage'
import { draftSounds } from '@/lib/draft-sounds'
import { pickConfirmVariants, useReducedMotion, REDUCED_MOTION_VARIANTS } from '@/lib/draft-animations'
import { formatPokemonName } from '@/utils/pokemon'
import { priceCapError, type PriceCap } from '@/lib/draft-feasibility'
import { WhatIfFit } from '@/components/draft/hq/WhatIfFit'
import { HQ_EYEBROW, STATUS_FILL, StatTile, TypeChip } from '@/components/team-hq/ui'

interface DraftConfirmationModalProps {
  pokemon: Pokemon | null
  isOpen: boolean
  onClose: () => void
  onConfirm: (pokemon: Pokemon) => void | Promise<void>
  currentBudget?: number
  draftedCount?: number
  maxDrafts?: number
  isLoading?: boolean
  /** settings.priceCaps: the server rejects a pick over a cap, so block it here too. */
  priceCaps?: PriceCap[]
  /** Costs already on the roster (for the price-cap count). */
  rosterCosts?: number[]
  /** The picker's roster: shows the "Team fit" preview (weaknesses, roles, speed). */
  roster?: Pokemon[]
  /** Points left before this pick; null hides the points line (tiered drafts). */
  budgetLeft?: number | null
}

export default function DraftConfirmationModal({
  pokemon,
  isOpen,
  onClose,
  onConfirm,
  currentBudget = 100,
  draftedCount = 0,
  maxDrafts = 6,
  isLoading = false,
  priceCaps,
  rosterCosts,
  roster,
  budgetLeft = null,
}: DraftConfirmationModalProps) {
  const reducedMotion = useReducedMotion()
  const [showFlash, setShowFlash] = useState(false)
  const confirmRef = useRef<HTMLButtonElement>(null)

  const {
    imageUrl,
    isLoading: imageLoading,
    hasError: imageError,
    handleImageError,
    handleImageLoad
  } = usePokemonImage({
    pokemonId: pokemon?.id || '',
    pokemonName: pokemon?.name || '',
    preferOfficialArt: false // Use animated GIF
  })

  const handleConfirmWithSound = useCallback((p: Pokemon) => {
    draftSounds.play('pick-confirm')
    setShowFlash(true)
    // The flash is decoration: never hold the pick back for it.
    onConfirm(p)
    setTimeout(() => setShowFlash(false), 350)
  }, [onConfirm])

  if (!pokemon) return null

  const remainingBudget = currentBudget - pokemon.cost
  const remainingSlots = maxDrafts - draftedCount - 1
  const isExpensive = pokemon.cost > 15
  const isOverBudget = remainingBudget < 0
  const wouldExhaustBudget = remainingBudget < 5 && remainingSlots > 0
  const capError = priceCapError(pokemon.cost, rosterCosts ?? [], priceCaps)
  const blocked = isOverBudget || !!capError

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent onOpenAutoFocus={e => {
        // Enter picks a card, Enter again confirms it; a blocked pick keeps the dialog's own first focus.
        if (confirmRef.current && !confirmRef.current.disabled) { e.preventDefault(); confirmRef.current.focus() }
      }} className="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col gap-0 overflow-hidden p-0 sm:p-0 sm:w-[95vw] rounded-b-none rounded-t-2xl sm:rounded-2xl max-sm:top-auto max-sm:bottom-0 max-sm:translate-y-0 max-sm:data-[state=open]:slide-in-from-bottom max-sm:data-[state=closed]:slide-out-to-bottom">
        <motion.div
          variants={reducedMotion ? REDUCED_MOTION_VARIANTS : pickConfirmVariants}
          initial="initial"
          animate="animate"
          data-pick-preview
          className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4"
        >
          {/* Header: 72px artwork left, name + types right */}
          <div className="flex items-center gap-3 pr-8">
            <div className="relative h-[72px] w-[72px] shrink-0 overflow-hidden rounded-xl border bg-muted">
              <AnimatePresence>
                {showFlash && (
                  <motion.div
                    className="absolute inset-0 z-20 bg-primary/30"
                    initial={{ opacity: 0.9 }}
                    animate={{ opacity: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.35 }}
                  />
                )}
              </AnimatePresence>
              {!imageError ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={imageUrl}
                  alt={formatPokemonName(pokemon.name)}
                  className="pixelated h-full w-full object-contain p-1"
                  onError={handleImageError}
                  onLoad={handleImageLoad}
                />
              ) : (
                <Sparkles className="m-auto h-full w-6 text-muted-foreground" aria-hidden />
              )}
              {imageLoading && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-hidden />
                </div>
              )}
            </div>
            <DialogHeader className="min-w-0 space-y-1 text-left sm:text-left">
              <p className={HQ_EYEBROW}>Draft pick</p>
              <DialogTitle className="text-lg font-bold leading-tight break-words">
                {formatPokemonName(pokemon.name)}
              </DialogTitle>
              <DialogDescription className="sr-only">Add this Pokémon to your draft team?</DialogDescription>
              <div className="flex flex-wrap gap-1">
                {pokemon.types.map(type => <TypeChip key={type.name} type={type.name} />)}
              </div>
            </DialogHeader>
          </div>

          {/* Team fit first, so it shows without scrolling */}
          {roster && <WhatIfFit roster={roster} candidate={pokemon} budgetLeft={budgetLeft} />}

          <dl aria-label="Cost" className="grid grid-cols-3 gap-2">
            <StatTile label="Cost" value={<span className="inline-flex items-center gap-1">{pokemon.cost}{isExpensive && <Crown className="h-4 w-4 text-amber-500" aria-label="Expensive" />}</span>} />
            <StatTile label="Left after" value={remainingBudget} tone={isOverBudget ? 'bad' : wouldExhaustBudget ? 'warn' : 'good'} />
            <StatTile label="Slots" value={`${draftedCount + 1}/${maxDrafts}`} />
          </dl>

          {capError && (
            <div role="alert" className={cn('flex items-start gap-2 rounded-lg p-2.5 text-sm font-medium', STATUS_FILL.bad)}>
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <p>{capError}</p>
            </div>
          )}
          {(isOverBudget || wouldExhaustBudget) && (
            <div className={cn('flex items-start gap-2 rounded-lg p-2.5 text-sm font-medium', STATUS_FILL[isOverBudget ? 'bad' : 'warn'])}>
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <p>
                {isOverBudget
                  ? `This would exceed your budget by ${Math.abs(remainingBudget)} points!`
                  : `This will use most of your budget with ${remainingSlots} slots remaining.`}
              </p>
            </div>
          )}

          <div>
            <p className={`${HQ_EYEBROW} mb-1 flex items-center gap-1`}><Zap className="h-3 w-3" aria-hidden />Key stats</p>
            <dl aria-label="Key stats" className="grid grid-cols-3 gap-2">
              <StatTile label="HP" value={pokemon.stats.hp} />
              <StatTile label="Atk" value={pokemon.stats.attack} />
              <StatTile label="BST" value={pokemon.stats.total} />
            </dl>
          </div>
        </motion.div>

        {/* Actions: always visible at the bottom */}
        <div className="flex shrink-0 gap-2 border-t bg-card p-3" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          <Button variant="outline" onClick={onClose} disabled={isLoading} className="h-11 flex-1 font-semibold">
            Cancel
          </Button>
          <Button
            ref={confirmRef}
            onClick={() => handleConfirmWithSound(pokemon)}
            // The Enter press that opened this dialog, still held down, must not confirm it.
            onKeyDown={e => { if (e.repeat) e.preventDefault() }}
            disabled={blocked || isLoading || showFlash}
            className="h-11 min-w-0 flex-1 font-bold"
          >
            {isLoading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden /> : <Crown className="mr-1.5 h-4 w-4" aria-hidden />}
            <span className="truncate">{isLoading ? 'Drafting...' : isOverBudget ? 'Over Budget' : capError ? 'Price cap reached' : `Draft ${formatPokemonName(pokemon.name)}`}</span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

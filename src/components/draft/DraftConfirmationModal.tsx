'use client'

import React, { useCallback, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Pokemon } from '@/types'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Sparkles, Zap, Crown, AlertTriangle, Loader2 } from 'lucide-react'
import { usePokemonImage } from '@/hooks/usePokemonImage'
import { draftSounds } from '@/lib/draft-sounds'
import { pickConfirmVariants, useReducedMotion, REDUCED_MOTION_VARIANTS } from '@/lib/draft-animations'
import { formatPokemonName, getTypeTextColor } from '@/utils/pokemon'
import { priceCapError, type PriceCap } from '@/lib/draft-feasibility'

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
}: DraftConfirmationModalProps) {
  const reducedMotion = useReducedMotion()
  const [showFlash, setShowFlash] = useState(false)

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
      <DialogContent className="max-w-md w-full sm:w-[95vw] max-h-[90dvh] overflow-y-auto p-0 sm:p-0 border-0 shadow-2xl rounded-b-none rounded-t-2xl sm:rounded-2xl max-sm:top-auto max-sm:bottom-0 max-sm:translate-y-0 max-sm:data-[state=open]:slide-in-from-bottom max-sm:data-[state=closed]:slide-out-to-bottom">
        <motion.div
          variants={reducedMotion ? REDUCED_MOTION_VARIANTS : pickConfirmVariants}
          initial="initial"
          animate="animate"
        >
        {/* Modern gradient background */}
        <div className="relative bg-gradient-to-br from-slate-50 via-white to-slate-50 dark:from-slate-900 dark:via-slate-800 dark:to-slate-900">
          {/* Header with Pokemon Image */}
          <div className="relative p-4 sm:p-6 md:p-8 text-center">
            {/* Subtle background pattern */}
            <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(96,165,250,0.1),transparent_50%)]" />

            <div className="relative z-10">
              <DialogHeader className="space-y-2 sm:space-y-3 mb-4 sm:mb-6">
                <DialogTitle className="text-xl sm:text-2xl md:text-3xl font-bold text-slate-900 dark:text-white flex items-center justify-center gap-2">
                  <Sparkles className="h-4 w-4 sm:h-5 sm:w-5 text-amber-500" />
                  <span className="truncate">Draft Confirmation</span>
                  <Sparkles className="h-4 w-4 sm:h-5 sm:w-5 text-amber-500" />
                </DialogTitle>
                <DialogDescription className="text-sm sm:text-base text-slate-600 dark:text-slate-400 px-2">
                  Add this Pokémon to your draft team?
                </DialogDescription>
              </DialogHeader>

              {/* Pokemon Image - Animated GIF */}
              <div className="flex justify-center my-4 sm:my-6 md:my-8">
                <div className="relative group">
                  {/* Animated glow effect */}
                  <div className="absolute inset-0 bg-gradient-to-r from-blue-500 via-purple-500 to-pink-500 rounded-full blur-xl opacity-20 group-hover:opacity-30 transition-opacity duration-300" />

                  {/* Image container */}
                  <div className="relative bg-gradient-to-br from-white to-slate-50 dark:from-slate-800 dark:to-slate-700 rounded-full p-4 sm:p-6 md:p-8 border-2 border-slate-200 dark:border-slate-600 shadow-xl">
                    {/* Confirm flash burst */}
                    <AnimatePresence>
                      {showFlash && (
                        <motion.div
                          className="absolute inset-0 rounded-full bg-white dark:bg-yellow-200 z-20"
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
                        className="relative z-10 drop-shadow-2xl pixelated w-[100px] h-[100px] sm:w-[120px] sm:h-[120px] md:w-[140px] md:h-[140px]"
                        onError={handleImageError}
                        onLoad={handleImageLoad}
                      />
                    ) : (
                      <div className="w-[100px] h-[100px] sm:w-[120px] sm:h-[120px] md:w-[140px] md:h-[140px] flex items-center justify-center">
                        <span className="text-4xl sm:text-5xl md:text-6xl">✨</span>
                      </div>
                    )}

                    {/* Loading spinner */}
                    {imageLoading && (
                      <div className="absolute inset-0 flex items-center justify-center bg-white/50 dark:bg-slate-800/50 rounded-full">
                        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Pokemon Info */}
              <div className="space-y-3 sm:space-y-4 md:space-y-5 px-2">
                <div>
                  <h3 className="text-2xl sm:text-2xl md:text-3xl font-bold text-slate-900 dark:text-white mb-2 sm:mb-3 truncate">
                    {formatPokemonName(pokemon.name)}
                  </h3>
                  <div className="flex justify-center gap-1 sm:gap-2 flex-wrap">
                    {pokemon.types.map((type) => (
                      <Badge
                        key={type.name}
                        className="font-bold px-3 sm:px-4 py-1 sm:py-1.5 text-xs sm:text-sm uppercase tracking-wide shadow-lg hover:scale-105 transition-transform"
                        style={{
                          backgroundColor: type.color,
                          color: getTypeTextColor(type.name),
                          boxShadow: `0 4px 12px ${type.color}50`
                        }}
                      >
                        {type.name}
                      </Badge>
                    ))}
                  </div>
                </div>

                {/* Cost Analysis */}
                <div className="bg-white dark:bg-slate-800 rounded-xl p-3 sm:p-4 md:p-5 space-y-2 sm:space-y-3 shadow-lg border border-slate-200 dark:border-slate-700">
                  <div className="flex items-center justify-between py-1.5 sm:py-2">
                    <span className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-300">Draft Cost:</span>
                    <div className="flex items-center gap-1 sm:gap-2">
                      <Badge
                        className={cn(
                          "font-bold px-2 sm:px-3 md:px-4 py-1 sm:py-1.5 text-xs sm:text-sm shadow-md",
                          pokemon.cost >= 25 ? "bg-gradient-to-r from-red-500 to-orange-500 text-white" :
                          pokemon.cost >= 20 ? "bg-gradient-to-r from-purple-500 to-pink-500 text-white" :
                          pokemon.cost >= 15 ? "bg-gradient-to-r from-blue-500 to-cyan-500 text-white" :
                          pokemon.cost >= 10 ? "bg-gradient-to-r from-green-500 to-emerald-500 text-white" :
                          "bg-gradient-to-r from-slate-500 to-slate-600 text-white"
                        )}
                      >
                        {pokemon.cost} pts
                      </Badge>
                      {isExpensive && <Crown className="h-4 w-4 sm:h-5 sm:w-5 text-amber-500" />}
                    </div>
                  </div>

                  <div className="h-px bg-slate-200 dark:bg-slate-700" />

                  <div className="flex items-center justify-between py-1.5 sm:py-2">
                    <span className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-300">Remaining Budget:</span>
                    <span className={cn(
                      "font-bold text-base sm:text-lg",
                      isOverBudget ? "text-red-600 dark:text-red-400" :
                      wouldExhaustBudget ? "text-orange-600 dark:text-orange-400" :
                      "text-green-600 dark:text-green-400"
                    )}>
                      {remainingBudget} pts
                    </span>
                  </div>

                  <div className="flex items-center justify-between py-1.5 sm:py-2">
                    <span className="text-xs sm:text-sm font-semibold text-slate-700 dark:text-slate-300">Team Slots:</span>
                    <span className="font-bold text-base sm:text-lg text-slate-900 dark:text-white">
                      {draftedCount + 1}/{maxDrafts}
                    </span>
                  </div>

                  {capError && (
                    <div role="alert" className="flex items-start gap-2 p-3 rounded-lg border bg-red-50 border-red-200 dark:bg-red-900/20 dark:border-red-800">
                      <AlertTriangle className="h-4 w-4 mt-0.5 text-red-600 dark:text-red-400" />
                      <p className="text-sm text-red-700 dark:text-red-300 font-medium">{capError}</p>
                    </div>
                  )}

                  {/* Warnings */}
                  {(isOverBudget || wouldExhaustBudget) && (
                    <div className={cn(
                      "flex items-start gap-2 p-3 rounded-lg border",
                      isOverBudget
                        ? "bg-red-50 border-red-200 dark:bg-red-900/20 dark:border-red-800"
                        : "bg-orange-50 border-orange-200 dark:bg-orange-900/20 dark:border-orange-800"
                    )}>
                      <AlertTriangle className={cn(
                        "h-4 w-4 mt-0.5",
                        isOverBudget ? "text-red-600 dark:text-red-400" : "text-orange-600 dark:text-orange-400"
                      )} />
                      <div className="text-sm">
                        {isOverBudget ? (
                          <p className="text-red-700 dark:text-red-300 font-medium">
                            This would exceed your budget by {Math.abs(remainingBudget)} points!
                          </p>
                        ) : (
                          <p className="text-orange-700 dark:text-orange-300 font-medium">
                            This will use most of your budget with {remainingSlots} slots remaining.
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Key Stats Preview */}
                <div className="bg-gradient-to-br from-slate-100 to-slate-50 dark:from-slate-800 dark:to-slate-700 rounded-xl p-3 sm:p-4 md:p-5 border border-slate-200 dark:border-slate-600 shadow-md">
                  <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white mb-3 sm:mb-4 flex items-center justify-center gap-2">
                    <Zap className="h-4 w-4 sm:h-5 sm:w-5 text-amber-500" />
                    Key Stats
                  </h4>
                  <div className="grid grid-cols-3 gap-2 sm:gap-3 md:gap-4 text-center">
                    <div className="space-y-0.5 sm:space-y-1">
                      <div className="text-xl sm:text-2xl font-bold text-red-600 dark:text-red-400">{pokemon.stats.hp}</div>
                      <div className="text-[10px] sm:text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">HP</div>
                    </div>
                    <div className="space-y-0.5 sm:space-y-1">
                      <div className="text-xl sm:text-2xl font-bold text-orange-600 dark:text-orange-400">{pokemon.stats.attack}</div>
                      <div className="text-[10px] sm:text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">ATK</div>
                    </div>
                    <div className="space-y-0.5 sm:space-y-1">
                      <div className="text-xl sm:text-2xl font-bold text-purple-600 dark:text-purple-400">{pokemon.stats.total}</div>
                      <div className="text-[10px] sm:text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">TOTAL</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Action Buttons — sticky at bottom on mobile for thumb reach */}
        <div className="flex gap-2 sm:gap-3 p-3 sm:p-4 md:p-6 bg-slate-50 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-700 sticky bottom-0 z-10" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          <Button
            variant="outline"
            onClick={onClose}
            disabled={isLoading}
            className="flex-1 h-12 sm:h-11 md:h-12 text-sm sm:text-base font-semibold border-2 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            Cancel
          </Button>
          <Button
            onClick={() => handleConfirmWithSound(pokemon)}
            disabled={blocked || isLoading || showFlash}
            className={cn(
              "flex-1 h-12 sm:h-11 md:h-12 text-sm sm:text-base font-bold shadow-lg transition-all duration-200",
              blocked || isLoading
                ? "bg-slate-400 hover:bg-slate-400 cursor-not-allowed opacity-60"
                : "brand-gradient-bg text-white hover:brightness-110 hover:shadow-xl hover:scale-[1.02]"
            )}
          >
            {isLoading ? (
              <Loader2 className="h-4 w-4 sm:h-5 sm:w-5 mr-1 sm:mr-2 animate-spin" />
            ) : (
              <Crown className="h-4 w-4 sm:h-5 sm:w-5 mr-1 sm:mr-2" />
            )}
            <span className="truncate">{isLoading ? "Drafting..." : isOverBudget ? "Over Budget" : capError ? "Price cap reached" : `Draft ${formatPokemonName(pokemon.name)}`}</span>
          </Button>
        </div>
        </motion.div>
      </DialogContent>
    </Dialog>
  )
}

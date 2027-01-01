import { ConnectionPill } from '@/components/draft/ConnectionStatus'
import { env } from '@/lib/env'
import type { ComponentProps } from 'react'
import manifest from '../../../../public/data/format-manifest.json'

const BLOCK = 'rounded-lg bg-muted animate-pulse'

/**
 * The live room's outline, shown until the draft has loaded: each bar has the height of the part that
 * replaces it (page.tsx), so the clock, teams and pool appear in place. It is in the server HTML, so its
 * preloads fetch what the pool needs in every format (fetchPokemonForFormat) before any JavaScript runs.
 */
export function RoomSkeleton({ roomCode, connection }: { roomCode?: string; connection?: ComponentProps<typeof ConnectionPill>['state'] }) {
  return (
    <div className="draft-room-mobile min-h-screen max-w-[100vw] overflow-x-clip bg-background">
      {env.supabase.url && <link rel="preconnect" crossOrigin="anonymous" href={env.supabase.url} />}
      <link rel="preload" as="fetch" crossOrigin="anonymous" href="/data/format-manifest.json" />
      <link rel="preload" as="fetch" crossOrigin="anonymous" href={`/data/pokemon_index_${manifest.pokemonIndexHash}.json`} />
      <div className="container mx-auto max-w-screen-2xl px-2 pb-24 pt-[calc(var(--draft-clock-height,5rem)+0.25rem)] sm:px-4 md:py-4">
        <div className="mb-1 flex min-h-11 items-center gap-1.5 px-1 sm:min-h-8 sm:gap-2.5">
          <h1 className="shrink-0 font-mono text-lg font-bold slashed-zero tracking-wider sm:text-xl">{roomCode || 'Draft room'}</h1>
          {connection && <ConnectionPill state={connection} />}
        </div>
        <div className="py-1 max-md:fixed max-md:inset-x-0 max-md:top-[var(--app-header-height,56px)] max-md:px-2 md:py-2" aria-hidden="true">
          <div className={`${BLOCK} h-[4.5rem]`} />
        </div>
        <p role="status" className="mb-1 flex h-9 items-center gap-2 px-1 text-sm text-muted-foreground md:mb-2">
          <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-b-2 border-primary" aria-hidden="true" />
          Connecting to draft room...
        </p>
        <div aria-hidden="true">
          <div className={`${BLOCK} mb-1 h-[6.25rem] md:hidden`} />
          <div className={`${BLOCK} mb-2 h-11`} />
          <div className="md:grid md:grid-cols-[minmax(0,1fr)_260px] md:items-start md:gap-4 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="space-y-2 rounded-lg border bg-card p-2 shadow-sm sm:p-4">
              <div className={`${BLOCK} h-5 w-40`} />
              <div className={`${BLOCK} h-11`} />
              <PoolCardsSkeleton />
            </div>
            <div className={`${BLOCK} hidden h-[36rem] md:block`} />
          </div>
        </div>
      </div>
    </div>
  )
}

/** Card outlines in the pool's own columns and card height (VirtualizedPokemonGrid, size md). */
export function PoolCardsSkeleton() {
  return (
    <div aria-hidden="true" className="grid h-[800px] grid-cols-2 content-start gap-3 overflow-hidden sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7">
      {Array.from({ length: 12 }, (_, i) => <div key={i} className="h-[260px] animate-pulse rounded-2xl bg-muted" />)}
    </div>
  )
}

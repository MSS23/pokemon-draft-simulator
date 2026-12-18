'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { Eye, LockKeyhole, Plus, RefreshCw, Search, Users } from 'lucide-react'
import { SidebarLayout } from '@/components/layout/SidebarLayout'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { getPublicDrafts } from '@/lib/draft-history-service'
import { LeagueService } from '@/lib/league-service'
import { getFormatById } from '@/lib/formats'
import { isDraftLive } from '@/utils/draft'
import { isValidRoomCode } from '@/lib/room-utils'

type PublicDraft = Awaited<ReturnType<typeof getPublicDrafts>>[number]

function roomStatus(draft: PublicDraft): keyof typeof priority {
  if (draft.status === 'setup') return draft.currentTeams < draft.maxTeams ? 'Open' : 'Full'
  return isDraftLive(draft.status, draft.updatedAt) ? 'Live' : 'Idle'
}

const priority = { Open: 0, Live: 1, Full: 2, Idle: 3 }
const filters = ['All', 'Open', 'Live', 'Drafts', 'Leagues'] as const
const refresh = { refetchInterval: 30_000, refetchOnWindowFocus: true, staleTime: 15_000, retry: 1 }

export default function LobbyPage() {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<typeof filters[number]>('All')
  const drafts = useQuery({
    queryKey: ['lobby', 'drafts'],
    queryFn: () => getPublicDrafts({ lobby: true, limit: 50 }),
    ...refresh,
  })
  const leagues = useQuery({
    queryKey: ['lobby', 'leagues'],
    queryFn: () => LeagueService.getLobbyLeagues(),
    ...refresh,
  })

  const query = search.trim().toLowerCase()
  const rooms = (drafts.data ?? [])
    .filter(d => isValidRoomCode(d.roomCode) && (d.status === 'setup' || d.status === 'active'))
    .map(draft => ({
      ...draft,
      status: roomStatus(draft),
      rules: draft.formatId ? getFormatById(draft.formatId)?.name : undefined,
    }))
    .sort((a, b) => priority[a.status] - priority[b.status])
  const visibleRooms = rooms.filter(d =>
    (filter === 'All' || filter === 'Drafts' || d.status === filter) &&
    [d.name, d.format, d.rules, d.roomCode].some(value => value?.toLowerCase().includes(query))
  )
  const visibleLeagues = (leagues.data ?? []).filter(l => l.name.toLowerCase().includes(query))
  const showLeagues = filter === 'All' || filter === 'Leagues'
  const showDrafts = filter !== 'Leagues'
  const busy = drafts.isFetching || leagues.isFetching
  const failed = [showDrafts && drafts.isError && 'drafts', showLeagues && leagues.isError && 'leagues'].filter(Boolean)
  const reset = () => { setSearch(''); setFilter('All') }

  return (
    <SidebarLayout>
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 sm:py-8 space-y-4 sm:space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight">Public Lobby</h1>
            <p className="text-sm text-muted-foreground mt-1" role="status">
              {drafts.isPending ? 'Checking rooms…' : drafts.isError ? 'Room availability may be out of date.' :
                `${rooms.filter(d => d.status === 'Open').length} open to join · ${rooms.filter(d => d.status === 'Live').length} live now`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" className="max-md:h-11 max-md:px-2 max-md:text-xs"><Link href="/join-draft">Join by code</Link></Button>
            <Button asChild className="hidden md:inline-flex"><Link href="/create-draft"><Plus />Create draft</Link></Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-48">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input type="search" aria-label="Search rooms and leagues" placeholder="Name, format or code"
              value={search} onChange={e => setSearch(e.target.value)} className="pl-10 max-md:h-11" />
          </div>
          <Button size="icon" className="max-md:size-11" variant="outline" aria-label="Refresh" disabled={busy}
            onClick={() => { void drafts.refetch(); void leagues.refetch() }}>
            <RefreshCw className={busy ? 'motion-safe:animate-spin' : ''} />
          </Button>
          <div role="group" aria-label="Show rooms" className="flex flex-wrap gap-1 w-full lg:w-auto">
            {filters.map(f => (
              <Button key={f} size="sm" className="max-md:h-11 max-md:flex-auto px-1 sm:px-3" aria-pressed={filter === f}
                variant={filter === f ? 'default' : 'ghost'} onClick={() => setFilter(f)}>{f}</Button>
            ))}
          </div>
        </div>
        {failed.length > 0 && (
          <p role="alert" className="text-sm text-destructive">
            Couldn’t refresh {failed.join(' and ')}. Use Refresh to try again.
          </p>
        )}
        {showDrafts && (
          <section className="space-y-3">
            <h2 className="font-semibold">Public drafts</h2>
            {drafts.isPending ? <p className="text-sm">Loading drafts…</p> : visibleRooms.length ? (
              <ul className="rounded-2xl border divide-y bg-card">
                {visibleRooms.map(room => {
                  const open = room.status === 'Open'
                  const free = room.maxTeams - room.currentTeams
                  return (
                    <li key={room.roomCode} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-4">
                      <Link prefetch={false} href={open ? `/join-draft?code=${room.roomCode}` : `/spectate/${room.roomCode}`}
                        className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-lg hover:bg-muted/60 focus-visible:outline-ring">
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-sm break-words max-w-full">{room.name}</span>
                            <Badge variant={room.status === 'Live' ? 'live' : 'secondary'}>{room.status}</Badge>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                            <span className="flex items-center gap-1"><Users size={14} />{room.currentTeams}/{room.maxTeams} teams</span>
                            <span className="capitalize">{room.format}</span>
                            {room.rules && <span>{room.rules}</span>}
                            {open && <span>{free} {free === 1 ? 'seat' : 'seats'} left</span>}
                            {open && room.hasPassword && <span className="flex items-center gap-1"><LockKeyhole size={13} />Password required</span>}
                            {room.spectatorCount > 0 && <span className="flex items-center gap-1"><Eye size={14} />{room.spectatorCount} watching</span>}
                          </div>
                        </div>
                        <span className={`inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold ${open ? 'bg-primary text-primary-foreground' : 'border'}`}>
                          {open ? 'Join' : 'Watch'}
                        </span>
                      </Link>
                      {open && (
                        <Link prefetch={false} href={`/spectate/${room.roomCode}`}
                          aria-label={`Watch ${room.name}`}
                          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-4 text-sm font-semibold hover:bg-muted">
                          <Eye size={16} aria-hidden />Watch
                        </Link>
                      )}
                    </li>
                  )
                })}
              </ul>
            ) : !drafts.isError && (
              <div className="rounded-xl bg-muted p-5 text-sm space-y-3">
                <p>{query ? 'No drafts match your search.' : filter === 'Open' ? 'No rooms have open seats.'
                  : filter === 'Live' ? 'No drafts are live right now.' : 'No public drafts right now.'}</p>
                <div className="flex flex-wrap gap-2">
                  {(query || filter !== 'All') && <Button variant="outline" onClick={reset}>Clear filters</Button>}
                  <Button asChild><Link href="/mock-draft">Practice against bots</Link></Button>
                </div>
              </div>
            )}
          </section>
        )}
        {showLeagues && (
          <section className="space-y-3">
            <h2 className="font-semibold">Public leagues</h2>
            {leagues.isPending ? <p className="text-sm">Loading leagues…</p> : visibleLeagues.length ? (
              <ul className="rounded-2xl border divide-y bg-card">
                {visibleLeagues.map(l => (
                  <li key={l.id}>
                    <Link prefetch={false} href={`/league/${l.id}`} className="flex items-center justify-between p-4 gap-4 hover:bg-muted/60">
                      <div className="min-w-0">
                        <p className="font-semibold text-sm break-words">{l.name}</p>
                        <p className="mt-1 text-xs text-muted-foreground">{l.teamCount} teams · {l.status === 'scheduled' ? 'Scheduled' : `Week ${l.currentWeek || 1}`}</p>
                      </div>
                      <span className="text-sm font-semibold">View</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : !leagues.isError && (
              <p className="text-sm text-muted-foreground">
                {query ? 'No leagues match your search.' : 'No public leagues right now.'}
                {query && <Button variant="link" onClick={reset}>Clear search</Button>}
              </p>
            )}
          </section>
        )}
      </div>
    </SidebarLayout>
  )
}

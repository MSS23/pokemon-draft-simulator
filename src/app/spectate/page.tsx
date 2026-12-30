"use client";

import Link from 'next/link'
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Search, Users, Clock, Eye, Play, Trophy } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { SidebarLayout } from "@/components/layout/SidebarLayout";
import { createLogger } from '@/lib/logger'
import { isDraftLive } from '@/utils/draft'
import { forPublicList } from '@/lib/draft-history-service'
import { ACTIVE_FETCH_LIMIT, TURN_COLUMNS, activeSince } from '@/lib/public-listing'
import { isValidRoomCode, normalizeRoomCode, ROOM_CODE_LENGTH } from '@/lib/room-utils'
import { useAuth } from '@/contexts/AuthContext'

const log = createLogger('SpectatePage')

interface PublicDraft {
  id: string;
  room_code: string;
  name: string;
  description?: string;
  format: string;
  status: string;
  max_teams: number;
  current_round: number;
  spectator_count: number;
  tags?: string[];
  teams_joined: number;
  total_picks: number;
  updated_at: string;
  last_activity: string;
  created_at: string;
}

export default function SpectatePage() {
  const router = useRouter();
  const [drafts, setDrafts] = useState<PublicDraft[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [searchCode, setSearchCode] = useState("");
  const [searchFilter, setSearchFilter] = useState("");
  const [userDraftIds, setUserDraftIds] = useState<Set<string>>(new Set());
  const { user } = useAuth();

  const loadPublicDrafts = useCallback(async () => {
    if (!supabase) {
      setLoadFailed(true);
      setLoading(false);
      return;
    }

    try {
      const { data, error } = await supabase
        .from("drafts")
        .select(`*, teams(count), ${TURN_COLUMNS}`)
        .eq("is_public", true)
        .in("status", ["setup", "active"])
        .is("deleted_at", null)
        .gte("updated_at", activeSince())
        .order("updated_at", { ascending: false })
        .limit(ACTIVE_FETCH_LIMIT);

      if (error) {
        setLoadFailed(true);
        log.error("Error loading public drafts:", error);
      } else {
        // teams_joined is not a column: the card showed "/4 teams".
        const publicDrafts = (await forPublicList(data ?? [], 20)).map((d) => ({
          ...d,
          teams_joined: (d as unknown as { teams?: { count: number }[] }).teams?.[0]?.count ?? 0,
        })) as unknown as PublicDraft[];
        setLoadFailed(false);
        setDrafts(publicDrafts.filter(draft => isValidRoomCode(draft.room_code)));

        if (!user || publicDrafts.length === 0) setUserDraftIds(new Set());
        // Check which of these drafts the current user is a participant in
        if (publicDrafts.length > 0 && user) {
          const draftIds = publicDrafts.map((d) => d.id);
          const { data: userTeams } = await supabase
            .from("teams")
            .select("draft_id")
            .eq("owner_id", user.id)
            .in("draft_id", draftIds);

          if (userTeams) {
            setUserDraftIds(new Set(userTeams.map((t) => t.draft_id)));
          }
        }
      }
    } catch (error) {
      setLoadFailed(true);
      log.error("Failed to load public drafts:", error);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadPublicDrafts();

    // Set up real-time subscription for public drafts
    if (supabase) {
      // public-drafts-list is intentionally PUBLIC (no private: true).
      // The /spectate lobby must work for anonymous visitors browsing
      // public drafts. The underlying public.drafts SELECT policy already
      // restricts visibility to drafts where is_public = true, so this
      // channel never leaks private-draft state. A dedicated
      // realtime_public_lobby_select_p029 policy grants anon + authenticated
      // SELECT access on this exact topic.
      const channel = supabase
        .channel("public-drafts-list")
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "drafts",
            filter: "is_public=eq.true",
          },
          () => {
            loadPublicDrafts();
          },
        )
        .subscribe();

      return () => {
        supabase.removeChannel(channel);
      };
    }
  }, [loadPublicDrafts]);

  const validCode = isValidRoomCode(searchCode);
  const term = searchFilter.trim().toLowerCase();
  const filteredDrafts = drafts.filter(
    (draft) =>
      draft.room_code.toLowerCase().includes(term) ||
      draft.name.toLowerCase().includes(term) ||
      draft.description?.toLowerCase().includes(term) ||
      draft.tags?.some((tag) =>
        tag.toLowerCase().includes(term),
      ),
  );

  const formatTimeAgo = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    if (Number.isNaN(diffMins)) return "";

    if (diffMins < 1) return "Just now";
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffMins < 1440) return `${Math.floor(diffMins / 60)}h ago`;
    return `${Math.floor(diffMins / 1440)}d ago`;
  };

  return (
    <SidebarLayout>
      <div className="mx-auto w-full min-w-0 max-w-6xl px-4 py-5 sm:px-6 sm:py-8">
        <h1 className="text-xl font-bold tracking-tight sm:text-2xl">Spectate drafts</h1>
        <p className="mt-1 text-sm text-muted-foreground">Watch picks, team builds and bids as they happen.</p>
        <form
          className="my-5 rounded-xl border bg-card p-4"
          onSubmit={event => {
            event.preventDefault();
            if (validCode) router.push('/spectate/' + searchCode);
          }}
        >
          <label htmlFor="spectate-room-code" className="text-sm font-semibold">Room code</label>
          <div className="mt-2 flex gap-2">
            <Input
              id="spectate-room-code"
              placeholder="ABC123"
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              aria-describedby="room-code-help"
              value={searchCode}
              onChange={event => setSearchCode(normalizeRoomCode(event.target.value))}
              className="h-11 min-w-0 max-w-xs font-mono text-base tracking-widest"
            />
            <Button type="submit" className="h-11" disabled={!validCode}>
              <Eye className="mr-2 h-4 w-4" />
              Watch
            </Button>
          </div>
          <p id="room-code-help" className="mt-2 text-xs text-muted-foreground">
            Enter the {ROOM_CODE_LENGTH} letters or numbers shared by the host.
          </p>
        </form>
        <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-lg font-semibold">Public drafts</h2>
          <div className="relative sm:w-72">
            <Search className="absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" />
            <Input type="search" aria-label="Search public drafts" placeholder="Search by name, code or tag"
              value={searchFilter} onChange={event => setSearchFilter(event.target.value)}
              className="h-11 pl-10 text-base md:text-sm" />
          </div>
        </div>
        {loadFailed && (
          <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-sm">
            Couldn’t refresh public drafts.
            <Button variant="outline" className="h-11" onClick={() => loadPublicDrafts()}>Retry</Button>
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {loading ? (
            [0, 1, 2].map(index => <Card key={index} className="h-40 animate-pulse bg-muted" />)
          ) : filteredDrafts.length === 0 ? (
            !loadFailed && (
              <div className="col-span-full rounded-xl border border-dashed px-4 py-8 text-center">
                <p className="font-semibold">{term ? "No matching drafts" : "No live public drafts right now"}</p>
                {term ? (
                  <Button variant="link" className="min-h-11" onClick={() => setSearchFilter("")}>Clear search</Button>
                ) : (
                  <p className="mt-1 text-sm text-muted-foreground">Have a room code? Enter it above to watch.</p>
                )}
              </div>
            )
          ) : (
            filteredDrafts.map(draft => {
              const live = isDraftLive(draft.status, draft.updated_at);
              return (
                <Card key={draft.id} className="flex min-w-0 flex-col [overflow-wrap:anywhere]">
                  <CardHeader className="p-4 pb-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={live ? 'default' : 'secondary'}>
                        {live ? 'Live' : draft.status === 'setup' ? 'Waiting' : 'Idle'}
                      </Badge>
                      <span className="text-xs uppercase text-muted-foreground">{draft.format}</span>
                      <span className="ml-auto flex items-center gap-1 text-sm text-muted-foreground">
                        <Eye className="h-4 w-4" /> {draft.spectator_count ?? 0}
                      </span>
                    </div>
                    <CardTitle className="text-base">{draft.name}</CardTitle>
                    {draft.description && <CardDescription>{draft.description}</CardDescription>}
                  </CardHeader>
                  <CardContent className="mt-auto space-y-3 px-4 pb-4">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <Users className="h-4 w-4 text-muted-foreground" />
                      <span>{draft.teams_joined}/{draft.max_teams} teams</span>
                      {draft.status === 'active' && <span>· Round {draft.current_round}</span>}
                      {draft.total_picks > 0 && <span>· {draft.total_picks} picks</span>}
                    </div>
                    {!!draft.tags?.length && (
                      <div className="flex flex-wrap gap-1">
                        {draft.tags.slice(0, 3).map(tag => <Badge key={tag} variant="outline">{tag}</Badge>)}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                      <div className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Clock className="h-3 w-3" />
                        {formatTimeAgo(draft.last_activity || draft.updated_at || draft.created_at)}
                      </div>
                      {userDraftIds.has(draft.id) && (
                        <Button asChild className="h-11">
                          <Link href={'/draft/' + draft.room_code}>
                            <Play className="mr-1 h-4 w-4" /> Rejoin
                          </Link>
                        </Button>
                      )}
                      <Button asChild className="h-11" variant="outline">
                          <Link prefetch={false} href={'/spectate/' + draft.room_code}>
                            <Eye className="mr-1 h-4 w-4" /> Watch
                          </Link>
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
        <div className="mt-6 flex justify-center">
          <Button variant="outline" className="min-h-11" asChild>
            <Link href="/watch-drafts?tab=leagues">
              <Trophy className="mr-2 h-4 w-4" /> Browse public leagues
            </Link>
          </Button>
        </div>
      </div>
    </SidebarLayout>
  );
}

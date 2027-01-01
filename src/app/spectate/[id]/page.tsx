"use client";

import { useState, useCallback, useMemo, useEffect } from "react";
import { teamOnClock } from "@/components/draft/room/room-logic";
import { fetchMakeupQueue } from "@/lib/draft-picks-service";
import { formatPokemonName } from "@/utils/pokemon";
import { auctionNominatorTeamId, isDraftLive } from "@/utils/draft";
import { parseDraftClockSettings, remainingTurnSeconds } from "@/lib/draft-clock";
import { lotPause } from "@/lib/auction-pause";
import { calculateDeadlineTimeRemaining } from "@/lib/draft-timer";
import { getServerClockOffsetMs } from "@/lib/server-clock";
import { useParams, useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LoadingScreen } from "@/components/ui/loading-states";
import { Badge } from "@/components/ui/badge";
import { ArrowLeft, Eye, RefreshCw, Monitor } from "lucide-react";
import { useDraftStateWithRealtime } from "@/hooks/useDraftRealtime";
import { ConnectionPill } from "@/components/draft/ConnectionStatus";
import { useRoomConnection } from "@/hooks/useRoomConnection";
import SpectatorDraftGrid from "@/components/spectator/SpectatorDraftGrid";
import SpectatorMode from "@/components/draft/SpectatorMode";
import TeamRoster from "@/components/team/TeamRoster";
import DraftProgress from "@/components/team/DraftProgress";
import { SidebarLayout } from "@/components/layout/SidebarLayout";
import type { TierDefinition } from "@/types";
import type { DraftEvent } from "@/lib/draft-realtime";

export default function SpectateRoomPage() {
  const params = useParams();
  const router = useRouter();
  const roomCode = (params.id as string)?.toLowerCase();

  // Validate room code format (should be 6 characters, not a UUID)
  const isValidRoomCode =
    roomCode && roomCode.length === 6 && !/[^a-z0-9]/.test(roomCode);

  const [error, setError] = useState<string | null>(null);
  const [recentActivity, setRecentActivity] = useState<
    Array<{
      id: string;
      type: "pick" | "bid" | "auction_start" | "auction_end" | "join" | "leave";
      teamName: string;
      pokemonName?: string;
      amount?: number;
      timestamp: string;
    }>
  >([]);

  // Generate a spectator user ID for presence tracking
  const spectatorId = useMemo(() => {
    if (typeof window === "undefined") return null;
    let id = sessionStorage.getItem("spectator-id");
    if (!id) {
      id = `spectator-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      sessionStorage.setItem("spectator-id", id);
    }
    return id;
  }, []);

  // Track pick activity from real-time events
  const handlePickEvent = useCallback((event: DraftEvent) => {
    const data = event.data;
    setRecentActivity((prev) => [
      {
        id: (data.id as string) || `pick-${Date.now()}`,
        type: "pick",
        teamName: (data.team_name as string) || "Unknown",
        pokemonName: (data.pokemon_name as string) || "Unknown",
        timestamp: (data.created_at as string) || new Date().toISOString(),
      },
      ...prev.slice(0, 9),
    ]);
  }, []);

  // Handle draft deletion
  const handleDraftDeleted = useCallback(() => {
    setError("This draft has been deleted by the host");
    setTimeout(() => {
      router.push("/spectate?deleted=true");
    }, 2000);
  }, [router]);

  // Validate room code format before subscribing
  const validatedRoomCode = isValidRoomCode ? roomCode : null;

  // Single hook handles initial fetch + real-time subscription
  const {
    draftState,
    isLoading,
    loadError,
    connectionStatus,
    reconnect,
  } = useDraftStateWithRealtime(validatedRoomCode, spectatorId, {
    enabled: !!validatedRoomCode,
    onPickEvent: handlePickEvent,
    onDraftDeleted: handleDraftDeleted,
  });
  const connection = useRoomConnection(connectionStatus.status);

  // Live turn clock (same rules as the draft room: quiet hours, pauses).
  const [turnSecondsLeft, setTurnSecondsLeft] = useState(0);
  const liveDraft = draftState?.draft;
  const liveStatus = liveDraft?.status;
  const liveTurnStartedAt = liveDraft?.turn_started_at;
  const liveSettings = liveDraft?.settings;
  useEffect(() => {
    const clock = parseDraftClockSettings(liveSettings);
    if (liveStatus !== "active" || !liveTurnStartedAt || clock.timeLimit <= 0) {
      setTurnSecondsLeft(0);
      return;
    }
    const tick = () =>
      setTurnSecondsLeft(
        remainingTurnSeconds(
          liveTurnStartedAt,
          clock.timeLimit,
          Date.now() + getServerClockOffsetMs(),
          clock.quietHours,
          liveSettings as Record<string, unknown>,
        ),
      );
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [liveStatus, liveTurnStartedAt, liveSettings]);

  // A running lot's own clock. Before migration 067 it runs on while the draft is paused.
  const liveLot = draftState?.auctions?.find(a => a.status === "active");
  const lotEnd = liveLot && !lotPause(liveLot, liveStatus === "paused", (liveSettings as { turnPausedAt?: unknown } | null)?.turnPausedAt).paused
    ? liveLot.auction_end : null;
  const [lotSecondsLeft, setLotSecondsLeft] = useState(0);
  useEffect(() => {
    if (!lotEnd) return;
    const tick = () => setLotSecondsLeft(calculateDeadlineTimeRemaining({ deadline: lotEnd, nowMs: Date.now() + getServerClockOffsetMs() }));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [lotEnd]);

  const [owed, setOwed] = useState<{ draftId: string; turn: number; teams: string[] } | null>(null);
  const draftId = liveDraft?.id;
  const currentTurn = liveDraft?.current_turn ?? 1;
  const rosterSize = liveSettings?.pokemonPerTeam ?? liveSettings?.maxPokemonPerTeam ?? 6;
  const makeupTurn = liveDraft?.format === "snake" &&
    (liveSettings as { timeoutAction?: string } | undefined)?.timeoutAction === "wishlist_then_skip" &&
    currentTurn > (draftState?.teams.length ?? 0) * rosterSize;
  useEffect(() => {
    if (!draftId || !makeupTurn || liveStatus !== "active") return;
    let cancelled = false;
    fetchMakeupQueue(draftId).then(teams => {
      if (!cancelled) setOwed({ draftId, turn: currentTurn, teams });
    }).catch(() => { /* Leave the picker unknown until the queue is available. */ });
    return () => { cancelled = true; };
  }, [draftId, makeupTurn, currentTurn, liveStatus]);

  // Show room code validation error
  const displayError = error || (roomCode && !isValidRoomCode
    ? "Invalid room code format. Room codes should be 6 characters (e.g., CC7A5I)"
    : loadError?.message || (!draftState && !isLoading ? "Draft room not found" : null));

  if (isLoading && validatedRoomCode) {
    return (
      <SidebarLayout>
        <LoadingScreen title="Loading Draft..." description="Connecting to spectator view" />
      </SidebarLayout>
    );
  }

  if (displayError || !draftState) {
    return (
      <SidebarLayout>
        <div className="min-h-screen bg-background flex items-center justify-center">
          <Card className="max-w-md">
            <CardHeader>
              <CardTitle role="heading" aria-level={1}>This draft cannot be shown</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-muted-foreground mb-4">
                {displayError || "Draft room not found"}
              </p>
              <div className="flex gap-2">
                <Button
                  onClick={() => router.push("/spectate")}
                  variant="outline"
                >
                  <ArrowLeft className="h-4 w-4 mr-2" />
                  Back to List
                </Button>
                <Button onClick={() => window.location.reload()}>
                  <RefreshCw className="h-4 w-4 mr-2" />
                  Retry
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </SidebarLayout>
    );
  }

  const currentPhase =
    draftState.draft.status === "setup"
      ? "setup"
      : draftState.draft.status === "active" &&
          draftState.draft.format === "auction"
        ? "auction"
        : draftState.draft.status === "active"
          ? "drafting"
          : draftState.draft.status === "paused"
            ? "paused"
            : "completed";

  const { teams, draft, participants } = draftState;
  const live = isDraftLive(draft.status, draft.updated_at);
  const makeupQueue = owed && owed.draftId === draftId && owed.turn === currentTurn ? owed.teams : [];
  const isAuction = currentPhase === "auction" || (currentPhase === "paused" && draft.format === "auction");
  const lot = isAuction ? draftState.auctions?.find(a => a.status === "active") : undefined;
  const pause = lotPause(lot, draft.status === "paused", (draft.settings as { turnPausedAt?: unknown } | null)?.turnPausedAt);
  const nominator = isAuction ? auctionNominatorTeamId(currentTurn,
    teams.map(t => ({ id: t.id, draftOrder: t.draft_order }))) : null;
  const currentTeam = isAuction
    ? teams.find(t => t.id === (lot ? lot.current_bidder : nominator))
    : teamOnClock(teams, currentTurn, draft.settings, makeupQueue);

  return (
    <SidebarLayout>
      <div className="min-h-screen bg-background transition-colors duration-500">
        <div className="page-wide max-w-screen-2xl">
          {/* Header */}
          <div className="mb-4 sm:mb-6">
            <div className="-ml-2 mb-1">
              <Button
                variant="ghost"
                size="sm"
                className="min-h-11 sm:min-h-8"
                onClick={() => router.push("/spectate")}
              >
                <ArrowLeft className="h-4 w-4 mr-2" />
                Back
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <Eye className="h-6 w-6 text-primary" />
              <h1 className="page-title brand-gradient-text">
                Spectating: <span className="font-mono slashed-zero">{roomCode.toUpperCase()}</span>
              </h1>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <Badge
                variant={live ? "default" : "secondary"}
              >
                {draft.status === "active" && !live
                  ? "Idle"
                  : draft.status.charAt(0).toUpperCase() + draft.status.slice(1)}
              </Badge>
              <Badge variant="outline">
                {draftState.draft.format === "auction"
                  ? "Auction Draft"
                  : (draftState.draft.settings as { scoringSystem?: string })?.scoringSystem === "tiered"
                  ? "Tiered Draft"
                  : "Points Draft"}
              </Badge>
              {(draftState.draft.status === "active" || connection !== "live") && <ConnectionPill state={connection} onReconnect={reconnect} />}
            </div>
            {/* Broadcast View Link */}
            <div className="mt-3 flex flex-col items-start gap-1 sm:items-center">
              <Button
                variant="outline"
                size="sm"
                className="min-h-11 sm:min-h-8"
                asChild
              >
                <a
                  href={`/spectate/${roomCode}/broadcast`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Monitor className="h-4 w-4 mr-2" />
                  Open Broadcast View
                </a>
              </Button>
              <span className="hidden text-xs text-muted-foreground sm:inline">
                For OBS Browser Source &mdash; 1920&times;1080
              </span>
            </div>
          </div>

          {/* Spectator Mode Component */}
          <div className="mb-6">
            <SpectatorMode
              currentPhase={currentPhase}
              participantCount={teams.filter(t => participants.some(p => p.team_id === t.id)).length}
              currentAction={
                (draft.status === "active" || (draft.status === "paused" && lot)) && currentTeam
                  ? {
                      type: lot ? "bid" : isAuction ? "nominate" : "pick",
                      pokemonName: lot ? formatPokemonName(lot.pokemon_name) : undefined,
                      teamName: currentTeam.name,
                      paused: pause.paused,
                      timeRemaining: lot && pause.at
                        ? calculateDeadlineTimeRemaining({ deadline: lot.auction_end, nowMs: Date.parse(pause.at) })
                        : lotEnd ? lotSecondsLeft
                        : isAuction ? undefined : turnSecondsLeft || undefined,
                    }
                  : undefined
              }
              recentActivity={recentActivity}
            />
          </div>

          {/* The round strip visualises regular snake turns only. */}
          {currentPhase === "drafting" && !makeupTurn && (
            <div className="mb-6">
              <DraftProgress
                currentTurn={currentTurn}
                totalTeams={draftState.teams.length}
                maxRounds={rosterSize}
                draftStatus="drafting"
                timeRemaining={turnSecondsLeft}
                teams={draftState.teams.map((team) => {
                  const participant = draftState.participants.find(
                    (p) => p.team_id === team.id,
                  );
                  const teamPicks = draftState.picks
                    .filter((pick) => pick.team_id === team.id)
                    .map((pick) => pick.pokemon_id);

                  return {
                    id: team.id,
                    name: team.name,
                    userName: participant?.display_name || "No trainer listed",
                    draftOrder: team.draft_order,
                    picks: teamPicks,
                    budgetRemaining: team.budget_remaining,
                  };
                })}
              />
            </div>
          )}

          {/* Team Rosters */}
          <div className="mb-6 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {draftState.teams.map((team) => {
              const participant = draftState.participants.find(
                (p) => p.team_id === team.id,
              );
              const teamPicks = draftState.picks.filter((pick) => pick.team_id === team.id);

              return (
                <TeamRoster
                  key={team.id}
                  team={{
                    id: team.id,
                    name: team.name,
                    userName: participant?.display_name || "No trainer listed",
                    draftOrder: team.draft_order,
                    picks: teamPicks.map((pick) => pick.pokemon_id),
                    pickCosts: teamPicks.map((pick) => pick.cost),
                    pickTiers: teamPicks.map((pick) => pick.tier_name),
                  }}
                  scoringSystem={draft.settings?.scoringSystem as "budget" | "tiered" | undefined}
                  tierConfig={draft.settings?.tierConfig as { tiers: TierDefinition[] } | undefined}
                  isCurrentTeam={currentTeam?.id === team.id}
                  isUserTeam={false}
                  showTurnIndicator={draftState.draft.status === "active"}
                  maxPokemonPerTeam={rosterSize}
                />
              );
            })}
          </div>

          {/* Pokemon Pool */}
          <div className="mb-6">
            <SpectatorDraftGrid
              draftData={{
                id: draftState.draft.id,
                customFormatId: draftState.draft.custom_format_id,
                settings: draftState.draft.settings || {},
                picks: draftState.picks,
                teams: draftState.teams,
              }}
            />
          </div>
        </div>
      </div>
    </SidebarLayout>
  );
}

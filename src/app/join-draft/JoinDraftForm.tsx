"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Users, Clock, Zap, Trophy, AlertCircle, Eye, UserPlus, LogIn } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useLate } from "@/hooks/useLate";
import { friendlyError } from "@/lib/friendly-error";
import { supabase } from "@/lib/supabase";
import { SidebarLayout } from "@/components/layout/SidebarLayout";
import { createLogger } from "@/lib/logger";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/room-utils";
import { validateName } from "@/lib/profanity";
import { deriveDisplayName, authUserNameSource } from "@/lib/display-name";
import { analytics } from "@/lib/analytics";
import { cn } from "@/lib/utils";

const log = createLogger("JoinDraft");

/** "No pick timer", "90s per pick", "5 min per pick", "24h per pick". */
function pickTimerLabel(seconds: number): string {
  if (seconds <= 0) return 'No pick timer'
  if (seconds < 120) return `${seconds}s per pick`
  if (seconds < 7200) return `${Math.round(seconds / 60)} min per pick`
  return `${Math.round(seconds / 3600)}h per pick`
}

/** "Ash's Team" within the 50-character limit, or nothing when that name would be refused. */
function suggestedTeamName(displayName: string): string {
  const suffix = "'s Team";
  const name = displayName.trim().slice(0, 50 - suffix.length).trimEnd() + suffix;
  return displayName.trim() && validateName(name, { maxLength: 50 }).ok ? name : "";
}

export function JoinDraftForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading } = useAuth();
  // A Clerk that never answers: show the invite card with its sign-in links instead of a form nobody can send.
  const late = useLate(loading);
  const authLoading = loading && !late;
  const [isJoining, setIsJoining] = useState(false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [draftInfo, setDraftInfo] = useState<any>(null);
  const [error, setError] = useState("");
  const [userDisplayName, setUserDisplayName] = useState("");
  const [, setLoadingProfile] = useState(true);

  const [formData, setFormData] = useState({
    teamName: "",
    roomCode: searchParams.get("code") || "",
    password: "",
  });
  const [requiresPassword, setRequiresPassword] = useState(false);
  const teamNameEdited = useRef(false);

  const lookupSequence = useRef(0);
  const handleInputChange = (field: string, value: string) => {
    setFormData((prev) => ({ ...prev, ...(field === "roomCode" ? { password: "" } : {}), [field]: value }));
    if (field === "teamName") teamNameEdited.current = true;
    if (field === "roomCode") {
      lookupSequence.current++;
      setIsJoining(false);
      setRequiresPassword(false);
      setError("");
      setDraftInfo(null);
    }
  };

  const lookupDraft = useCallback(async () => {
    const request = ++lookupSequence.current;
    if (!isValidRoomCode(formData.roomCode.trim())) {
      setError("Enter the six letters or numbers in your room code.");
      return;
    }

    setIsJoining(true);
    setError("");
    try {
      // Server-side lookup: RLS hides private drafts from users who have not
      // joined yet, so a client query cannot find them by code.
      const res = await fetch(
        `/api/draft/join?roomCode=${encodeURIComponent(formData.roomCode.trim())}`,
      );
      if (request !== lookupSequence.current) return;
      if (!res.ok) {
        setDraftInfo(null);
        const message = res.status === 404 ? "Draft room not found. Check the code with your host." : "Couldn’t load the room. Please try again.";
        setError(message);
        analytics.joinFailed({ roomCode: formData.roomCode.trim(), error: message });
        return;
      }
      const info = await res.json();
      if (request !== lookupSequence.current) return;
      setRequiresPassword(!!info.hasPassword);
      setDraftInfo(info);
    } catch (error) {
      if (request !== lookupSequence.current) return;
      log.error("Failed to lookup draft:", error);
      setDraftInfo(null);
      setError("Couldn’t load the room. Please try again.");
    } finally {
      if (request === lookupSequence.current) setIsJoining(false);
    }
  }, [formData.roomCode]);

  const handleJoinDraft = async (asSpectator: boolean) => {
    if (!asSpectator && !userDisplayName.trim()) {
      setError("Please wait for your profile to load");
      return;
    }

    if (!asSpectator && !formData.teamName.trim()) {
      setError("Please enter a team name");
      return;
    }

    if (!asSpectator) {
      const teamCheck = validateName(formData.teamName, { fieldLabel: 'Team name', maxLength: 50 });
      if (!teamCheck.ok) { setError(teamCheck.reason!); return; }
    }

    if (requiresPassword && !formData.password.trim()) {
      setError("This draft requires a password");
      return;
    }

    if (!user?.id) {
      setError("Please sign in to join a draft");
      return;
    }

    setIsJoining(true);
    try {
      const { DraftService } = await import("@/lib/draft-service");
      const { grantDraftAccess } = await import("@/lib/draft-access");

      // /api/draft/join checks the password server-side (401/429 surface via the catch below).
      if (asSpectator) {
        // Join as spectator (no team)
        await DraftService.joinAsSpectator({
          roomCode: formData.roomCode,
          userId: user.id,
          displayName: userDisplayName,
          password: formData.password,
        });

        grantDraftAccess(formData.roomCode, false);
        router.push(`/draft/${formData.roomCode.toLowerCase()}?spectator=true`);
      } else {
        // Join as participant with team
        const result = await DraftService.joinDraft({
          roomCode: formData.roomCode,
          userId: user.id,
          teamName: formData.teamName,
          displayName: userDisplayName,
          password: formData.password,
        });

        grantDraftAccess(formData.roomCode, false);

        // Check if auto-joined as spectator (draft was full/started)
        if (result.asSpectator) {
          analytics.joinFailed({ roomCode: formData.roomCode, error: "No seat left" });
          router.push(
            `/draft/${formData.roomCode.toLowerCase()}?spectator=true`,
          );
        } else {
          router.push(`/draft/${formData.roomCode.toLowerCase()}`);
        }
      }
    } catch (error) {
      log.error("Failed to join draft:", error);
      analytics.joinFailed({ roomCode: formData.roomCode, error: error instanceof Error ? error.message : "" });
      setError(friendlyError(error, "Failed to join draft room. Please try again."));
    } finally {
      setIsJoining(false);
    }
  };

  // Load user profile on mount
  useEffect(() => {
    async function loadUserProfile() {
      if (authLoading) return;

      // Signed out: the invite card explains that an account is needed.
      if (!user) {
        setLoadingProfile(false);
        return;
      }

      try {
        if (!supabase) throw new Error("Supabase not configured");

        log.debug("Loading profile for user:", user.id);

        const { data: profile, error: profileError } = await supabase
          .from("user_profiles")
          .select("display_name")
          .eq("user_id", user.id)
          .maybeSingle();

        if (profileError) {
          log.error("Profile query error:", profileError);
          throw profileError;
        }

        // No profile row yet: Clerk username -> name -> email local-part.
        const fallbackName = deriveDisplayName(authUserNameSource(user));
        if (!profile) {
          log.warn("No profile found, using Clerk name as display name");
          setUserDisplayName(fallbackName);
        } else {
          log.debug("Profile loaded:", profile);
          const profileData = profile as { display_name: string };
          setUserDisplayName(profileData.display_name || fallbackName);
        }
      } catch (error) {
        log.error("Error loading profile:", error);
        // Don't block the user - use the Clerk name as fallback
        const fallbackName = deriveDisplayName(authUserNameSource(user));
        setUserDisplayName(fallbackName);
        // Clear the error so user can still proceed
        setError("");
      } finally {
        setLoadingProfile(false);
      }
    }

    loadUserProfile();
  }, [user, authLoading]);

  // A suggestion only: never replaces what the user typed or cleared.
  useEffect(() => {
    if (teamNameEdited.current) return;
    setFormData((prev) => ({ ...prev, teamName: suggestedTeamName(userDisplayName) }));
  }, [userDisplayName]);

  // Depend on the id, not the user object: a new object identity per render
  // would re-run the lookup on every render.
  const userId = user?.id;
  const signedOut = !authLoading && !user;
  useEffect(() => {
    // Signed-out visitors get the public room preview too, so the invite card
    // can show what they are being invited to.
    if (isValidRoomCode(formData.roomCode.trim()) && !authLoading) {
      lookupDraft();
    }
  }, [formData.roomCode, authLoading, userId, lookupDraft]);

  const viewedInfo = useRef<string | null>(null);
  useEffect(() => {
    const code = normalizeRoomCode(formData.roomCode);
    if (authLoading || !draftInfo || viewedInfo.current === code) return;
    viewedInfo.current = code;
    analytics.inviteViewed({ roomCode: code, signedIn: !signedOut, status: draftInfo.status ?? "waiting", full: isRoomFull(draftInfo) });
  }, [draftInfo, authLoading, signedOut, formData.roomCode]);

  if (signedOut) {
    return (
      <SidebarLayout>
        <SignedOutInvite
          roomCode={normalizeRoomCode(formData.roomCode)}
          onLookup={(code) => {
            if (code === normalizeRoomCode(formData.roomCode)) void lookupDraft();
            else handleInputChange("roomCode", code);
          }}
          loading={isJoining}
          draftInfo={draftInfo}
          error={error}
        />
      </SidebarLayout>
    );
  }

  const isFormValid =
    userDisplayName.trim() &&
    formData.roomCode.trim() &&
    formData.teamName.trim();

  const status: string = draftInfo?.status ?? "waiting";
  const full = isRoomFull(draftInfo);
  const hasTeam = draftInfo?.hasTeam === true;
  const canJoin = !!draftInfo && !hasTeam && status === "waiting" && !full;
  const [roomTitle, roomHint] = hasTeam
    ? ["You already have a team in this draft", "Open the room to carry on."]
    : canJoin
      ? ["Draft Found!", null]
      : full
        ? ["This draft is full", "Every seat is taken. You can still watch."]
        : status === "completed"
          ? ["This draft has finished", "You can still look at the room."]
          : status === "active" || status === "paused"
            ? ["This draft has already started", "New teams cannot join now. You can still watch."]
            : ["This draft is closed", "New teams cannot join."];

  return (
    <SidebarLayout>
      <div className="page-narrow space-y-4 sm:space-y-6">
        {/* Header */}
        <div>
          <h1 className="page-title mb-1">Join Draft Room</h1>
          <p className="text-sm text-muted-foreground">
            Enter a room code to join an existing Pokémon draft.
          </p>
        </div>

            <Card>
              <CardContent className="space-y-4 p-[var(--card-pad)]">
                {/* Room Code */}
                <div id="tour-join-code" className="space-y-4">
                  <Label htmlFor="draft-room-code">Room Code</Label>
                  <div className="flex gap-2">
                    <Input
                      id="draft-room-code"
                      placeholder="ABC123"
                      autoCapitalize="characters"
                      autoComplete="off"
                      spellCheck={false}
                      value={formData.roomCode}
                      onChange={(e) =>
                        handleInputChange(
                          "roomCode",
                          normalizeRoomCode(e.target.value),
                        )
                      }
                      className="min-w-0 h-12 md:h-12 text-center font-mono text-lg tracking-widest"
                      maxLength={6}
                      aria-label="Room code"
                      aria-required="true"
                    />
                    <Button
                      onClick={lookupDraft}
                      className="h-12 px-3"
                      disabled={!isValidRoomCode(formData.roomCode) || isJoining}
                      variant="outline"
                    >
                      {isJoining ? "Looking up..." : "Find Room"}
                    </Button>
                  </div>
                </div>

                {/* Error Display */}
                {error && (
                  <div role="alert" className="p-4 bg-destructive/10 rounded-lg border border-destructive/20">
                    <div className="flex items-center gap-2 text-destructive">
                      <AlertCircle className="h-4 w-4 flex-shrink-0" />
                      <span className="text-sm font-medium">{error}</span>
                    </div>
                  </div>
                )}

                {/* Draft Info */}
                {draftInfo && (
                  <div role="status" className={cn("space-y-3 p-3 rounded-lg border", canJoin || hasTeam ? "bg-success/10 border-success/20" : "bg-muted")}>
                    <h3 className={cn("font-semibold flex items-center gap-2", (canJoin || hasTeam) && "text-success")}>
                      <Trophy className="h-4 w-4" />
                      {roomTitle}
                    </h3>
                    {roomHint && <p className="text-sm text-muted-foreground">{roomHint}</p>}
                    <div className="flex flex-wrap gap-2 [&>*]:whitespace-normal [&>*]:max-w-full">
                      <Badge
                        variant="secondary"
                        className="flex items-center gap-1 justify-center"
                      >
                        <Users className="h-3 w-3" />
                        {draftInfo.currentTeams}/{draftInfo.maxTeams} teams
                      </Badge>
                      <Badge
                        variant="secondary"
                        className="flex items-center gap-1 justify-center"
                      >
                        <Zap className="h-3 w-3" />
                        <span className="capitalize">{draftInfo.draftType}</span>&nbsp;draft
                      </Badge>
                      <Badge
                        variant="secondary"
                        className="flex items-center gap-1 justify-center"
                      >
                        <Clock className="h-3 w-3" />
                        {pickTimerLabel(Number(draftInfo.timeLimit) || 0)}
                      </Badge>
                      <Badge
                        variant="secondary"
                        className="flex items-center gap-1 justify-center"
                      >
                        <Trophy className="h-3 w-3" />
                        {draftInfo.pokemonPerTeam} Pokémon
                      </Badge>
                      <Badge variant="secondary" className="justify-center">
                        {full ? "Full" : STATUS_COPY[status] ?? status}
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                      Created by: <strong>{draftInfo.createdBy}</strong>
                    </p>
                  </div>
                )}

                {/* User Identity */}
                {draftInfo && !hasTeam && (
                  <div id="tour-join-team" className="space-y-4">
                    {canJoin && <>
                    <h3 className="font-semibold text-foreground flex items-center gap-2">
                      <Users className="h-5 w-5" />
                      Your Identity
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label
                          htmlFor="userName"
                          className="text-sm font-medium"
                        >
                          Your Username
                        </Label>
                        <div className="flex items-center gap-2">
                          <Input
                            id="userName"
                            value={userDisplayName}
                            disabled
                            className="min-w-0 bg-muted text-muted-foreground"
                          />
                          <Badge variant="secondary" className="text-xs">
                            From Profile
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Your display name from your profile settings
                        </p>
                      </div>
                      <div className="space-y-2">
                        <Label
                          htmlFor="teamName"
                          className="text-sm font-medium"
                        >
                          Team Name
                        </Label>
                        <Input
                          id="teamName"
                          placeholder="Enter team name"
                          value={formData.teamName}
                          onChange={(e) =>
                            handleInputChange("teamName", e.target.value)
                          }
                          className="min-h-11"
                          aria-required="true"
                        />
                      </div>
                    </div>

                    </>}

                    {/* Password Field */}
                    {requiresPassword && (
                      <div className="space-y-2">
                        <Label
                          htmlFor="password"
                          className="text-sm font-medium text-red-700 dark:text-red-400"
                        >
                          Password Required *
                        </Label>
                        <Input
                          id="password"
                          type="password"
                          placeholder="Enter draft password"
                          value={formData.password}
                          onChange={(e) =>
                            handleInputChange("password", e.target.value)
                          }
                          className="bg-white dark:bg-card border-red-300 dark:border-red-700"
                          aria-required="true"
                        />
                        <p className="text-xs text-red-600 dark:text-red-400">
                          This is a private draft and requires a password to
                          join
                        </p>
                      </div>
                    )}

                    {/* Spectate: opens the room at once, no team needed */}
                    <div className="pt-4 border-t border-border">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-medium">Just watching?</h4>
                          <p className="text-xs text-muted-foreground">Open the room now, no team needed</p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleJoinDraft(true)}
                          disabled={isJoining}
                          className="min-h-11 flex items-center gap-2"
                        >
                          <Eye className="h-4 w-4" />
                          Spectate
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </CardContent>

              <CardFooter className="gap-3 [&>button]:min-h-11">
                <Button
                  variant="outline"
                  onClick={() => router.push("/")}
                  className="flex-1"
                >
                  Cancel
                </Button>
                {hasTeam && (
                  <Button
                    onClick={() => router.push(`/draft/${formData.roomCode.trim().toLowerCase()}`)}
                    className="flex-1"
                  >
                    Open draft room
                  </Button>
                )}
                {canJoin && (
                  <Button
                    onClick={() => handleJoinDraft(false)}
                    disabled={!isFormValid || isJoining}
                    className="flex-1"
                  >
                    {isJoining ? "Joining..." : "Join Draft"}
                  </Button>
                )}
              </CardFooter>
            </Card>
      </div>
    </SidebarLayout>
  );
}

interface PublicDraftInfo {
  currentTeams?: number;
  maxTeams?: number;
  draftType?: string;
  status?: string;
  hasPassword?: boolean;
  formatName?: string;
}

/** Every seat of a room that has not started is taken. */
function isRoomFull(info: PublicDraftInfo | null): boolean {
  return !!info && (info.status ?? "waiting") === "waiting" && info.maxTeams != null && (info.currentTeams ?? 0) >= info.maxTeams;
}

const STATUS_COPY: Record<string, string> = {
  waiting: "Open for players",
  active: "Drafting now",
  paused: "Paused",
  completed: "Finished",
};

/** Signed-out invite card: room summary (no names) plus sign-up / sign-in links that come back here. */
function SignedOutInvite({
  onLookup,
  loading,
  roomCode,
  draftInfo,
  error,
}: {
  onLookup: (code: string) => void;
  loading: boolean;
  roomCode: string;
  draftInfo: PublicDraftInfo | null;
  error: string;
}) {
  const [entry, setEntry] = useState(roomCode);
  const code = normalizeRoomCode(entry);
  const editing = code !== roomCode;
  const full = isRoomFull(draftInfo);
  const returnTo = isValidRoomCode(code) ? `/join-draft?code=${encodeURIComponent(code)}` : "/join-draft";
  const query = `?redirect_url=${encodeURIComponent(returnTo)}`;

  const viewedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!isValidRoomCode(roomCode) || viewedFor.current === roomCode) return;
    viewedFor.current = roomCode;
    analytics.inviteViewedSignedOut({ roomCode });
  }, [roomCode]);

  const draftType = draftInfo?.draftType
    ? `${draftInfo.draftType.charAt(0).toUpperCase()}${draftInfo.draftType.slice(1)} draft`
    : null;

  return (
    <div className="page-narrow space-y-4 sm:space-y-6">
      <div>
        <h1 className="page-title mb-1">
          {isValidRoomCode(roomCode) && !editing && !error ? "You've been invited to a Pokémon draft" : "Join a Pokémon draft"}
        </h1>
        <p className="text-sm text-muted-foreground">
          Check your room before signing in. You need a free account to join.
        </p>
      </div>

      <Card data-testid="signed-out-invite">
        <CardContent className="space-y-4 p-[var(--card-pad)]">
          <form className="space-y-2" onSubmit={event => {
            event.preventDefault();
            if (isValidRoomCode(code)) onLookup(code);
          }}>
            <Label htmlFor="invite-code">Room code</Label>
            <div className="flex gap-2">
              <Input id="invite-code" className="font-mono h-12 md:h-12 text-center text-lg tracking-widest min-w-0" autoComplete="off" autoCapitalize="characters" spellCheck={false}
                placeholder="ABC123" value={entry} onChange={e => setEntry(normalizeRoomCode(e.target.value))} />
              <Button className="h-12 px-3" type="submit" variant="outline" disabled={!isValidRoomCode(code) || (loading && !editing)}>
                {loading && !editing ? "Checking…" : "Find room"}
              </Button>
            </div>
            {entry && !isValidRoomCode(code) && <p className="text-xs text-muted-foreground">Enter six letters or numbers.</p>}
          </form>

          {draftInfo && !editing && (
            <p role="status" className="text-sm font-semibold">
              <span className="font-mono">{roomCode}</span> · {draftInfo.hasPassword ? "Password required" : "Room found"}
            </p>
          )}
          {draftInfo && !editing && (
            <div className="flex flex-wrap gap-2 [&>div]:max-w-full [&>div]:whitespace-normal">
              {draftInfo.formatName && (
                <Badge variant="secondary" className="justify-center gap-1">
                  <Trophy className="h-3 w-3" />
                  {draftInfo.formatName}
                </Badge>
              )}
              {draftType && (
                <Badge variant="secondary" className="justify-center gap-1">
                  <Zap className="h-3 w-3" />
                  {draftType}
                </Badge>
              )}
              {draftInfo.maxTeams != null && (
                <Badge variant="secondary" className="justify-center gap-1">
                  <Users className="h-3 w-3" />
                  {draftInfo.currentTeams ?? 0}/{draftInfo.maxTeams} seats filled
                </Badge>
              )}
              {draftInfo.status && (
                <Badge variant="secondary" className="justify-center gap-1">
                  <Clock className="h-3 w-3" />
                  {full ? "Full" : STATUS_COPY[draftInfo.status] ?? draftInfo.status}
                </Badge>
              )}
            </div>
          )}

          {error && !editing && (
            <div role="alert" className="flex items-center gap-2 p-3 text-sm text-destructive bg-destructive/10 rounded-lg border border-destructive/20">
              <AlertCircle className="h-4 w-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </CardContent>

        <CardFooter className="flex flex-col sm:flex-row gap-3 [&>a]:min-h-11">
          <Button asChild className="w-full sm:flex-1">
            <Link
              href={`/sign-up${query}`}
              onClick={() => analytics.inviteSignupClicked({ roomCode: isValidRoomCode(code) ? code : "", action: "sign_up" })}
            >
              <UserPlus className="h-4 w-4 mr-2" aria-hidden="true" />
              Create free account to join
            </Link>
          </Button>
          <Button asChild variant="outline" className="w-full sm:flex-1">
            <Link
              href={`/sign-in${query}`}
              onClick={() => analytics.inviteSignupClicked({ roomCode: isValidRoomCode(code) ? code : "", action: "sign_in" })}
            >
              <LogIn className="h-4 w-4 mr-2" aria-hidden="true" />
              I have an account
            </Link>
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}

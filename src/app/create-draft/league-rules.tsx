"use client";

/**
 * Create-draft "League rules": night pause, timeout action, skip penalty and
 * price caps (drafts.settings.quietHours / timeoutAction / skipPenaltySeconds /
 * priceCaps). Every rule is optional; the defaults send nothing, so a draft
 * behaves exactly as before. Server rules: src/lib/draft-clock.ts,
 * src/lib/draft-tick.ts and migration 20261201120000.
 */
import { useMemo } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Moon, Plus, Trash2 } from "lucide-react";
import { PICK_TIMER_PRESETS, normalizeQuietHours, type QuietHours, type TimeoutAction } from "@/lib/draft-clock";
import type { DraftTemplatePreset } from "@/lib/draft-template-presets";
import type { PriceCap } from "@/lib/draft-feasibility";
import { PowerRulesFields } from "@/components/league/power-rules/PowerRulesEditors";
import { DEFAULT_POWER_RULES, powerRulesPayload, powerRulesSummary, type PowerRulesDraft } from "@/lib/league-rules/draft-form";

export interface PriceCapRow { maxCount: string; minCost: string; maxCost: string }

export interface LeagueRulesState {
  quietEnabled: boolean;
  quietStart: string;
  quietEnd: string;
  timeZone: string;
  /** True once the host picked a zone (stops the browser-zone default). */
  timeZoneTouched: boolean;
  timeoutAction: TimeoutAction;
  /** Seconds as a string; "0" = no penalty. */
  skipPenaltySeconds: string;
  priceCaps: PriceCapRow[];
  /** Tera Captains, forme pricing and complex bans (src/lib/league-rules); off by default. */
  power: PowerRulesDraft;
}

export const DEFAULT_LEAGUE_RULES: LeagueRulesState = {
  quietEnabled: false,
  quietStart: "00:00",
  quietEnd: "08:00",
  timeZone: "Europe/London",
  timeZoneTouched: false,
  timeoutAction: "autopick",
  skipPenaltySeconds: "0",
  priceCaps: [],
  power: DEFAULT_POWER_RULES,
};

export const browserTimeZone = (): string | null => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
};

export type LeaguePreset = DraftTemplatePreset & { leagueRules: Partial<LeagueRulesState> };

/** League-style presets shown before the generic templates. */
export const LEAGUE_PRESETS: LeaguePreset[] = [
  {
    id: "league-of-rage",
    name: "League of Rage",
    description: "14-team points snake, 10 Pokémon, 300 points. 4 h per pick, clock paused 00:00-08:00 UK time. Timed out with no queue? Skipped, 2 h next pick, made up at the end.",
    icon: "🔥",
    settings: {
      maxTeams: "14",
      draftType: "points",
      timeLimit: "14400",
      pokemonPerTeam: "10",
      // 300 (owner choice, 2026-12-11). Must stay above 106: the 10 cheapest of the default
      // pool cost 106, and a lower budget fails feasibility and blocks "Next".
      budgetPerTeam: "300",
      scoringSystem: "budget",
      createLeague: true,
    },
    leagueRules: {
      quietEnabled: true,
      quietStart: "00:00",
      quietEnd: "08:00",
      timeZone: "Europe/London",
      timeZoneTouched: true,
      timeoutAction: "wishlist_then_skip",
      skipPenaltySeconds: "7200",
    },
  },
];

const intOrNull = (v: string) => (/^\d+$/.test(v.trim()) ? parseInt(v, 10) : null);

/** Complete price-cap rows as settings.priceCaps (incomplete rows are dropped). */
export function priceCapsFromRows(rows: PriceCapRow[]): PriceCap[] {
  const caps: PriceCap[] = [];
  for (const row of rows) {
    const maxCount = intOrNull(row.maxCount);
    const minCost = intOrNull(row.minCost);
    const maxCost = intOrNull(row.maxCost);
    if (maxCount === null || minCost === null) continue;
    // "Max N at price X (or X-Y)": an empty upper price means exactly X.
    caps.push({ minCost, maxCost: maxCost ?? minCost, maxCount });
  }
  return caps;
}

/** Problems that block creating the draft (shown inline and on submit). */
export function leagueRulesErrors(state: LeagueRulesState, timeLimit: number): string[] {
  const errors: string[] = [];
  if (state.quietEnabled && timeLimit > 0 && !normalizeQuietHours({ start: state.quietStart, end: state.quietEnd, timeZone: state.timeZone })) {
    errors.push("Night pause needs a start and end time that differ, and a valid time zone.");
  }
  for (const cap of priceCapsFromRows(state.priceCaps)) {
    if (cap.maxCost !== undefined && cap.maxCost < cap.minCost) errors.push(`Price cap ${cap.minCost}-${cap.maxCost}: the upper price must be at least the lower one.`);
    if (cap.minCost > 5000 || (cap.maxCost ?? 0) > 5000 || cap.maxCount > 30) errors.push("Price caps allow prices up to 5000 and counts up to 30.");
  }
  if (state.priceCaps.length > 10) errors.push("Use at most 10 price caps.");
  return errors;
}

/** settings keys for POST /api/draft/create. Defaults produce nothing. */
export function leagueRulesPayload(state: LeagueRulesState, timeLimit: number, isAuction: boolean, customPool = false): {
  quietHours?: QuietHours;
  timeoutAction?: TimeoutAction;
  skipPenaltySeconds?: number;
  priceCaps?: PriceCap[];
} & ReturnType<typeof powerRulesPayload> {
  const out: ReturnType<typeof leagueRulesPayload> = { ...powerRulesPayload(state.power, { isAuction, customPool }) };
  if (timeLimit > 0 && state.quietEnabled) {
    const quietHours = normalizeQuietHours({ start: state.quietStart, end: state.quietEnd, timeZone: state.timeZone });
    if (quietHours) out.quietHours = quietHours;
  }
  if (isAuction) return out;
  if (state.timeoutAction === "wishlist_then_skip") {
    out.timeoutAction = "wishlist_then_skip";
    const penalty = intOrNull(state.skipPenaltySeconds) ?? 0;
    if (timeLimit > 0 && penalty > 0) out.skipPenaltySeconds = penalty;
  }
  const caps = priceCapsFromRows(state.priceCaps);
  if (caps.length) out.priceCaps = caps;
  return out;
}

const formatSeconds = (s: number) => PICK_TIMER_PRESETS.find((p) => p.value === s)?.label ?? `${s}s`;
const capText = (c: PriceCap) => `max ${c.maxCount} at ${c.maxCost === undefined ? `${c.minCost}+` : c.maxCost === c.minCost ? c.minCost : `${c.minCost}-${c.maxCost}`} pts`;

/** One-line summaries for the review step. */
export function leagueRulesSummary(state: LeagueRulesState, timeLimit: number, isAuction: boolean, customPool = false): string[] {
  const p = leagueRulesPayload(state, timeLimit, isAuction, customPool);
  const lines: string[] = [];
  if (p.quietHours) lines.push(`Clock paused ${p.quietHours.start}-${p.quietHours.end} (${p.quietHours.timeZone})`);
  if (p.timeoutAction === "wishlist_then_skip") {
    lines.push(`Timeout: queue pick, else skip (made up at the end)${p.skipPenaltySeconds ? `; next pick ${formatSeconds(p.skipPenaltySeconds)}` : ""}`);
  }
  if (p.priceCaps?.length) lines.push(`Price caps: ${p.priceCaps.map(capText).join(", ")}`);
  return [...lines, ...powerRulesSummary(state.power, { isAuction, customPool })];
}

const FALLBACK_ZONES = [
  "UTC", "Europe/London", "Europe/Dublin", "Europe/Paris", "Europe/Berlin", "Europe/Madrid", "Europe/Rome",
  "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "America/Toronto",
  "America/Sao_Paulo", "Asia/Tokyo", "Asia/Seoul", "Asia/Singapore", "Asia/Kolkata", "Australia/Sydney", "Pacific/Auckland",
];

function useTimeZones(current: string): string[] {
  return useMemo(() => {
    let zones: string[] = FALLBACK_ZONES;
    try {
      const all = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone");
      if (all?.length) zones = all;
    } catch {
      // keep the fallback list
    }
    return zones.includes(current) ? zones : [current, ...zones];
  }, [current]);
}

interface LeagueRulesFieldsProps {
  value: LeagueRulesState;
  onChange: (next: LeagueRulesState) => void;
  timeLimit: number;
  isAuction: boolean;
  /** Pool format for the power-rules (forme prices, Pokémon suggestions); omit to hide them. */
  formatId?: string;
  customPool?: boolean;
}

export function LeagueRulesFields({ value, onChange, timeLimit, isAuction, formatId, customPool = false }: LeagueRulesFieldsProps) {
  const zones = useTimeZones(value.timeZone);
  const set = (patch: Partial<LeagueRulesState>) => onChange({ ...value, ...patch });
  const setCap = (index: number, patch: Partial<PriceCapRow>) =>
    set({ priceCaps: value.priceCaps.map((row, i) => (i === index ? { ...row, ...patch } : row)) });
  const errors = leagueRulesErrors(value, timeLimit);
  const timed = timeLimit > 0;

  return (
    <div className="space-y-4 p-4 bg-muted/50 rounded-lg">
      <h3 className="font-semibold text-foreground flex items-center gap-2 text-sm">
        <Moon className="h-4 w-4 text-primary" />
        League rules <span className="text-xs font-normal text-muted-foreground">(optional)</span>
      </h3>

      {/* Night pause */}
      <div className="space-y-2">
        <div className="flex items-start gap-3">
          <input
            type="checkbox"
            id="quietEnabled"
            checked={value.quietEnabled}
            disabled={!timed}
            onChange={(e) => set({ quietEnabled: e.target.checked })}
            className="mt-1 h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
          />
          <div>
            <Label htmlFor="quietEnabled" className="text-sm font-medium cursor-pointer">Pause the pick clock overnight</Label>
            <p className="text-xs text-muted-foreground mt-0.5">
              {timed ? "Time inside this window does not count against anyone's pick." : "Needs a pick time limit."}
            </p>
          </div>
        </div>
        {value.quietEnabled && timed && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:pl-7">
            <div className="space-y-1">
              <Label htmlFor="quietStart" className="text-xs">From</Label>
              <Input id="quietStart" type="time" className="min-w-0 min-h-11 max-w-full dark:[color-scheme:dark]" value={value.quietStart} onChange={(e) => set({ quietStart: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="quietEnd" className="text-xs">Until</Label>
              <Input id="quietEnd" type="time" className="min-w-0 min-h-11 max-w-full dark:[color-scheme:dark]" value={value.quietEnd} onChange={(e) => set({ quietEnd: e.target.value })} />
            </div>
            <div className="space-y-1 col-span-2 sm:col-span-1">
              <Label className="text-xs">Time zone</Label>
              <Select value={value.timeZone} onValueChange={(timeZone) => set({ timeZone, timeZoneTouched: true })}>
                <SelectTrigger aria-label="Night pause time zone"><SelectValue /></SelectTrigger>
                <SelectContent className="max-h-72">
                  {zones.map((zone) => <SelectItem key={zone} value={zone}>{zone.replace(/_/g, " ")}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
        )}
      </div>

      {!isAuction && (
        <>
          {/* Timeout action + penalty */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-sm font-medium">When a pick times out</Label>
              <Select value={value.timeoutAction} onValueChange={(v) => set({ timeoutAction: v as TimeoutAction })}>
                <SelectTrigger aria-label="When a pick times out"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="autopick">Auto-pick</SelectItem>
                  <SelectItem value="wishlist_then_skip">Skip the pick</SelectItem>
                </SelectContent>
              </Select>
              {/* The detail lives here: the closed select cut the long labels off. */}
              <p className="text-xs text-muted-foreground">
                {value.timeoutAction === "autopick"
                  ? "Picks from the team's queue, else the cheapest legal Pokémon."
                  : "Picks from the team's queue. With an empty queue the pick is skipped and made up at the end."}
              </p>
            </div>
            {value.timeoutAction === "wishlist_then_skip" && timed && (
              <div className="space-y-1">
                <Label className="text-sm font-medium">Next pick after a skip</Label>
                <Select value={value.skipPenaltySeconds} onValueChange={(v) => set({ skipPenaltySeconds: v })}>
                  <SelectTrigger aria-label="Pick time after a skip"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">Normal pick time</SelectItem>
                    {PICK_TIMER_PRESETS.map((p) => <SelectItem key={p.value} value={String(p.value)}>{p.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {/* Price caps */}
          <div className="space-y-2">
            <Label className="text-sm font-medium">Price caps</Label>
            <p className="text-xs text-muted-foreground">Limit how many Pokémon each team can draft at a price (or price range). Leave the second price empty for one exact price; use a high number for &ldquo;and above&rdquo;.</p>
            {value.priceCaps.map((row, i) => (
              <div key={i} className="flex flex-wrap items-center gap-1.5 text-sm">
                <span>Max</span>
                <Input aria-label="Max Pokémon" inputMode="numeric" className="w-16 min-h-11" value={row.maxCount} onChange={(e) => setCap(i, { maxCount: e.target.value.replace(/\D/g, "") })} />
                <span>Pokémon at</span>
                <Input aria-label="Price" inputMode="numeric" className="w-20 min-h-11" value={row.minCost} onChange={(e) => setCap(i, { minCost: e.target.value.replace(/\D/g, "") })} />
                <span>to</span>
                <Input aria-label="Up to price (optional)" inputMode="numeric" className="w-20 min-h-11" placeholder="same" value={row.maxCost} onChange={(e) => setCap(i, { maxCost: e.target.value.replace(/\D/g, "") })} />
                <span>pts</span>
                <Button type="button" variant="ghost" size="sm" aria-label="Remove price cap" onClick={() => set({ priceCaps: value.priceCaps.filter((_, j) => j !== i) })}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            {value.priceCaps.length < 10 && (
              <Button type="button" variant="outline" size="sm" onClick={() => set({ priceCaps: [...value.priceCaps, { maxCount: "1", minCost: "", maxCost: "" }] })}>
                <Plus className="h-4 w-4 mr-1" /> Add price cap
              </Button>
            )}
          </div>
        </>
      )}

      {formatId && (
        <PowerRulesFields value={value.power} onChange={(power) => set({ power })} formatId={formatId} isAuction={isAuction} customPool={customPool} />
      )}

      {errors.length > 0 && (
        <div className="text-xs text-destructive space-y-0.5" role="alert">
          {errors.map((e) => <p key={e}>{e}</p>)}
        </div>
      )}
    </div>
  );
}

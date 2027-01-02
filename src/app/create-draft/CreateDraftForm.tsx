"use client";

import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { initialFormatId } from "./format-param";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardFooter,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SelectLabel,
  SelectSeparator,
  SelectGroup,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import {
  Zap,
  Trophy,
  Shield,
  Info,
  Eye,
  Tag,
  Download,
  ChevronRight,
  ChevronLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Coins,
  Gavel,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { notify } from "@/lib/notifications";
import { friendlyError } from '@/lib/friendly-error'
import { validateName } from "@/lib/profanity";
import {
  OFFERED_FORMATS,
  getFormatById,
  getPopularFormats,
  DEFAULT_FORMAT,
} from "@/lib/formats";
import CSVUpload from "@/components/draft/CSVUpload";
import {
  exportFormatWithProgress,
  downloadFormatCSV,
  createCustomFormatTemplate,
} from "@/lib/format-export";
import { SidebarLayout } from "@/components/layout/SidebarLayout";
import { useAuth } from "@/contexts/AuthContext";
import { LoadingLine } from "@/components/team-hq/ui";
import { useLate } from "@/hooks/useLate";
import { HIDE_WHILE_RESTORING, setRestoring, SHOW_WHILE_RESTORING } from "@/lib/restoring";
import { attemptDone, attemptToken } from "@/lib/create-attempt";
import { clearSent, readUnsent, saveUnsent } from "@/lib/unsent-input";
import { grantDraftAccess } from "@/lib/draft-access";
import { cn } from "@/lib/utils";
import { CREATE_FORM } from "./form-name";
import { readSetup, type SavedSetup } from "./saved-setup";
import { createLogger } from '@/lib/logger'
import { TierDefinition } from '@/types'
import {
  DEFAULT_TIER_CONFIG,
  fitTierConfigToRosterSize,
  getTierRosterSize,
  tierInfoToDefinitions,
  validateTierConfig,
} from '@/lib/tier-utils'
import {
  USAGE_PRICING_TEMPLATES,
  getTemplatesForFormat,
  templateToCostOverrides,
  getDefaultTierCost,
  type UsagePricingTemplate,
} from '@/lib/usage-pricing-templates'
import { DRAFT_TEMPLATE_PRESETS, type DraftTemplatePreset } from '@/lib/draft-template-presets'
import { DraftTypeComparison } from '@/components/draft/DraftTypeComparison'
import { FormatExplainer } from '@/components/draft/FormatExplainer'
import { analytics } from '@/lib/analytics'
import { fetchPokemonForFormat, loadPokemonNameIndex } from '@/lib/pokemon-api'
import { checkDraftFeasibility, customPoolCosts } from '@/lib/draft-feasibility'
import { canonicalCustomPool } from '@/lib/custom-pool-keys'
import { pokemonEntryId } from '@/lib/pokemon-aliases'
import { PICK_TIMER_PRESETS } from '@/lib/draft-clock'
import {
  DEFAULT_LEAGUE_RULES,
  LEAGUE_PRESETS,
  LeagueRulesFields,
  browserTimeZone,
  leagueRulesErrors,
  leagueRulesPayload,
  leagueRulesSummary,
  priceCapsFromRows,
  type LeagueRulesState,
} from './league-rules'

const log = createLogger('CreateDraftPage')

// ─── Step definitions ───────────────────────────────────────────────────
const STEPS = [
  { id: 'type', label: 'Draft Type' },
  { id: 'setup', label: 'Setup' },
  { id: 'rules', label: 'Rules' },
  { id: 'review', label: 'Review' },
] as const

// ─── Draft type cards ───────────────────────────────────────────────────
const DRAFT_TYPES: {
  value: string;
  icon: LucideIcon;
  title: string;
  subtitle: string;
  badge?: string;
  desc: string;
  example: string;
  bestFor: string;
}[] = [
  {
    value: "tiered",
    icon: Trophy,
    title: "Tiered Draft",
    subtitle: "Most popular",
    badge: "Most popular",
    desc: "Choose how many Pokémon each team can pick from each tier. Pick order reverses every round.",
    example: "Example: Every team must finish with 1 S-tier, 2 A-tier, 2 B-tier, and 3 C-tier Pokemon.",
    bestFor: "Best for balanced, competitive leagues where every team feels fair.",
  },
  {
    value: "points",
    icon: Coins,
    title: "Points Draft",
    subtitle: "Classic snake",
    desc: "Build your team within a points budget. Pick order reverses every round.",
    example: "Example: With 100 points, you might spend 25 on a star pick and spread the rest across role players.",
    bestFor: "Best for groups who enjoy the strategy of snake-order drafting.",
  },
  {
    value: "auction",
    icon: Gavel,
    title: "Auction Draft",
    subtitle: "Live bidding",
    desc: "Take turns nominating Pokémon and bid live. The highest bidder wins each pick.",
    example: "Example: Someone nominates Garchomp — bidding starts at 1 and players bid up. Don't overspend early!",
    bestFor: "Best for experienced groups who want high-energy, interactive drafts.",
  },
]

/** `account` keeps what is typed in this browser until it is sent; without one nothing is kept. */
export function CreateDraftForm({ account = null, onStartOver }: { account?: string | null; onStartOver?: () => void }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: authLoading } = useAuth();
  const late = useLate(authLoading);
  const [showMorePresets, setShowMorePresets] = useState(false);
  const [showTemplates, setShowTemplates] = useState(true);
  const [step, setStep] = useState<number>(0);
  const [isCreating, setIsCreating] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [formData, setFormData] = useState({
    userName: "",
    teamName: "",
    maxTeams: "4",
    draftType: "",  // empty = must pick
    timeLimit: "0",
    pokemonPerTeam: "6",
    budgetPerTeam: "100",
    // useState only reads this on first render, so later user changes win
    formatId: initialFormatId(searchParams.get("format")),
    isPublic: false, // private unless the host ticks "Public draft"
    description: "",
    tags: "",
    password: "",
    useCustomFormat: false,
    createLeague: true,
    splitIntoConferences: false,
    leagueWeeks: "4",
    scoringSystem: "budget" as "budget" | "tiered",
  });
  const [tierConfig, setTierConfig] = useState<TierDefinition[]>(DEFAULT_TIER_CONFIG);
  const [customPricing, setCustomPricing] = useState<Record<string, number> | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const tierRosterSize = getTierRosterSize(tierConfig);
  // Pool data for the live feasibility check (same module the server runs).
  const [formatPoolCosts, setFormatPoolCosts] = useState<{ formatId: string; costs: number[] } | null>(null);
  // normalizePokemonName key -> { id, slug } for species AND forms/Megas (form ids are PokeAPI ids > 10000).
  const [speciesIndex, setSpeciesIndex] = useState<Map<string, { id: string; name: string }> | null>(null);
  const usingCustomPool = !!customPricing;
  const [leagueRules, setLeagueRules] = useState<LeagueRulesState>(DEFAULT_LEAGUE_RULES);
  // Night-pause zone defaults to the host's browser zone (after mount: no SSR mismatch).
  useEffect(() => {
    const zone = browserTimeZone();
    if (zone) setLeagueRules((prev) => (prev.timeZoneTouched ? prev : { ...prev, timeZone: zone }));
  }, []);
  const priceCaps = useMemo(() => priceCapsFromRows(leagueRules.priceCaps), [leagueRules.priceCaps]);

  useEffect(() => {
    if (usingCustomPool) return;
    const formatId = formData.formatId;
    let cancelled = false;
    fetchPokemonForFormat(formatId)
      .then((list) => { if (!cancelled) setFormatPoolCosts({ formatId, costs: list.map((p) => p.cost) }); })
      .catch((error) => log.warn('Could not load format pool for the feasibility check', error));
    return () => { cancelled = true; };
  }, [formData.formatId, usingCustomPool]);

  useEffect(() => {
    if (!usingCustomPool || speciesIndex) return;
    loadPokemonNameIndex()
      .then((index) => setSpeciesIndex(new Map([...index].map(([key, entry]) => [key, { id: pokemonEntryId(entry), name: entry.name }]))))
      .catch((error) => log.warn('Could not load the dex index for the feasibility check', error));
  }, [usingCustomPool, speciesIndex]);

  const feasibility = useMemo(() => {
    // Custom pools: the same canonical pool the server checks (custom-pool-keys.ts).
    const poolCosts = customPricing
      ? speciesIndex
        ? canonicalCustomPool(customPricing, (key) => speciesIndex.get(key)).map((entry) => entry.cost)
        : customPoolCosts(customPricing)
      : formatPoolCosts?.formatId === formData.formatId ? formatPoolCosts.costs : null;
    if (!poolCosts || !formData.draftType) return null;
    return checkDraftFeasibility({
      draftType: formData.draftType as "tiered" | "points" | "auction",
      maxTeams: parseInt(formData.maxTeams),
      rosterSize: formData.draftType === 'tiered' ? tierRosterSize : parseInt(formData.pokemonPerTeam),
      budgetPerTeam: parseInt(formData.budgetPerTeam),
      poolCosts,
      tiers: tierConfig,
      customPool: !!customPricing,
      priceCaps: formData.draftType === 'auction' ? undefined : priceCaps,
    });
  }, [customPricing, speciesIndex, formatPoolCosts, formData.formatId, formData.draftType, formData.maxTeams, formData.pokemonPerTeam, formData.budgetPerTeam, tierRosterSize, tierConfig, priceCaps]);
  const isInfeasible = feasibility?.ok === false;

  // Pre-fill user data when authenticated, unless the host got to the field before Clerk answered
  const nameTouched = useRef(false);
  useEffect(() => {
    if (authLoading || !user || nameTouched.current) return;
    if (user.user_metadata?.display_name) {
      setFormData((prev) => ({ ...prev, userName: user.user_metadata.display_name }));
    } else if (user.email) {
      setFormData((prev) => ({ ...prev, userName: user.email?.split("@")[0] || "User" }));
    }
  }, [authLoading, user]);

  const formatParam = searchParams.get("format");
  const [restored, setRestored] = useState(false);
  /** The saved setup had a password, which is not saved, and the host has not typed one since. */
  const [passwordLost, setPasswordLost] = useState(false);
  // Before paint, so a saved setup never shows the empty form first.
  useLayoutEffect(() => {
    const saved = readSetup(readUnsent(account, CREATE_FORM), formData, formatParam);
    if (saved) {
      nameTouched.current = true;
      setShowTemplates(false);
      setStep(saved.step);
      setFormData(saved.formData);
      setPasswordLost(saved.hadPassword);
      setTierConfig(saved.tierConfig);
      setCustomPricing(saved.customPricing);
      setSelectedTemplateId(saved.selectedTemplateId);
      setLeagueRules(saved.leagueRules);
      setRestored(true);
    }
    setRestoring(false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once; another account is another form (key in CreateDraft)
  const unsent = useMemo<SavedSetup<typeof formData>>(() => ({
    step, formatParam, tierConfig, customPricing, selectedTemplateId, leagueRules,
    formData: { ...formData, password: "" }, hadPassword: passwordLost || !!formData.password,
  }), [step, formatParam, formData, passwordLost, tierConfig, customPricing, selectedTemplateId, leagueRules]);
  useEffect(() => {
    if (!showTemplates) saveUnsent(account, CREATE_FORM, unsent);
  }, [account, showTemplates, unsent]);

  const applyPresetTemplate = useCallback((preset: DraftTemplatePreset) => {
    setFormData((prev) => ({
      ...prev,
      maxTeams: preset.settings.maxTeams,
      draftType: preset.settings.draftType,
      timeLimit: preset.settings.timeLimit,
      pokemonPerTeam: preset.settings.pokemonPerTeam,
      budgetPerTeam: preset.settings.budgetPerTeam ?? '100',
      formatId: preset.settings.formatId ?? DEFAULT_FORMAT,
      scoringSystem: preset.settings.scoringSystem ?? 'budget',
      createLeague: preset.settings.createLeague ?? true,
      leagueWeeks: preset.settings.leagueWeeks ?? '4',
    }));
    const presetRules = (preset as Partial<(typeof LEAGUE_PRESETS)[number]>).leagueRules;
    setLeagueRules((prev) => ({
      ...DEFAULT_LEAGUE_RULES,
      timeZone: prev.timeZone,
      timeZoneTouched: prev.timeZoneTouched,
      ...presetRules,
    }));
    if (preset.settings.draftType === 'tiered') {
      setTierConfig(fitTierConfigToRosterSize(DEFAULT_TIER_CONFIG, parseInt(preset.settings.pokemonPerTeam)));
    }
    setShowTemplates(false);
    setStep(1); // skip draft type step since template pre-fills it
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleInputChange = useCallback((field: string, value: string | boolean) => {
    if (field === "password") setPasswordLost(false);
    setFormData((prev) => {
      if (prev[field as keyof typeof prev] === value) return prev;
      const newData = { ...prev, [field]: value };

      if (field === "draftType") {
        if (value === "tiered") {
          newData.scoringSystem = "tiered"
          if (Number(prev.budgetPerTeam) < 10) newData.budgetPerTeam = "100"
        } else {
          newData.scoringSystem = "budget"
          if (value !== "auction" && parseInt(prev.pokemonPerTeam) < 6) {
            newData.pokemonPerTeam = "6"
          }
        }
      }
      return newData;
    });
  }, []);

  // Get available usage-based pricing templates for the selected format
  const availableTemplates = getTemplatesForFormat(formData.formatId);
  const allTemplates = USAGE_PRICING_TEMPLATES;

  const applyUsageTemplate = useCallback((template: UsagePricingTemplate) => {
    const overrides = templateToCostOverrides(template);
    const defaultCost = getDefaultTierCost(template);

    // Set custom pricing with the template overrides
    setCustomPricing(overrides);
    setSelectedTemplateId(template.id);
    handleInputChange("useCustomFormat", true);

    // If using tiered draft, also populate the tier config from the template
    if (formData.draftType === "tiered") {
      const tierColors = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#6366f1', '#94a3b8'];
      const newTierConfig: TierDefinition[] = template.tiers
        .filter(t => t.name !== 'F-Tier' || t.pokemon.length > 0)
        .map((tier, i) => ({
          name: tier.name.replace('-Tier', '').charAt(0),
          label: tier.name,
          cost: tier.cost,
          minCost: tier.cost,
          color: tierColors[i] || '#94a3b8',
          slotsPerTeam: 1,
        }));
      if (!newTierConfig.some(t => t.cost === defaultCost)) {
        newTierConfig.push({
          name: 'F',
          label: 'F-Tier',
          cost: defaultCost,
          minCost: 0,
          color: '#94a3b8',
          slotsPerTeam: 1,
        });
      }
      setTierConfig(fitTierConfigToRosterSize(newTierConfig, parseInt(formData.pokemonPerTeam)));
    }

    notify.success("Template Applied", `Loaded ${Object.keys(overrides).length} Pokemon with usage-based pricing`);
  }, [formData.draftType, formData.pokemonPerTeam, handleInputChange]);

  const clearUsageTemplate = useCallback(() => {
    setCustomPricing(null);
    setSelectedTemplateId(null);
    handleInputChange("useCustomFormat", false);
    if (formData.draftType === "tiered") {
      setTierConfig(DEFAULT_TIER_CONFIG);
    }
  }, [formData.draftType, handleInputChange]);

  // ─── Format helpers ─────────────────────────────────────────────────
  const selectedFormat = getFormatById(formData.formatId);
  const popularFormats = getPopularFormats();

  const getCategoryIcon = (category: string) => {
    switch (category) {
      case "vgc": return "🏆";
      case "smogon": return "⚔️";
      case "custom": return "🎯";
      default: return "📋";
    }
  };

  const getDifficultyColor = (complexity: number) => {
    if (complexity <= 2) return "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200";
    if (complexity <= 3) return "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200";
    return "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200";
  };

  const formatTimeLimit = (seconds: string): string => {
    const time = parseInt(seconds);
    if (time === 0) return "No limit";
    if (time < 60) return `${time}s`;
    if (time < 3600) return `${Math.floor(time / 60)}m`;
    return time % 3600 === 0 ? `${time / 3600}h` : `${Math.floor(time / 3600)}h ${Math.floor((time % 3600) / 60)}m`;
  };

  const handleExportFormat = async () => {
    if (!selectedFormat) return;
    setIsExporting(true);
    setExportProgress(0);
    try {
      const csvContent = await exportFormatWithProgress(
        formData.formatId,
        (loaded, total) => { setExportProgress(Math.round((loaded / total) * 100)); },
      );
      downloadFormatCSV(formData.formatId, csvContent);
      notify.success("Export Complete", `${selectedFormat.shortName} format exported successfully!`);
    } catch (error) {
      log.error("Export error:", error);
      notify.error("Export Failed", friendlyError(error, "Failed to export format"));
    } finally {
      setIsExporting(false);
      setExportProgress(0);
    }
  };

  const _handleDownloadTemplate = () => {
    const template = createCustomFormatTemplate();
    const blob = new Blob([template], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", "custom-format-template.csv");
    link.style.visibility = "hidden";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    notify.success("Template Downloaded", "Edit the CSV and upload it to create your custom format");
  };

  // ─── Step validation ────────────────────────────────────────────────
  const tierValidation = formData.draftType === "tiered" ? validateTierConfig(tierConfig) : null;
  const teamCountValid = Number(formData.maxTeams) >= 2 && Number(formData.maxTeams) <= 32;
  const rosterValid = formData.draftType === 'tiered' || (
    Number(formData.pokemonPerTeam) >= (formData.draftType === 'auction' ? 1 : 6) && Number(formData.pokemonPerTeam) <= 30
  );
  const budgetValid = Number(formData.budgetPerTeam) >= 10 && Number(formData.budgetPerTeam) <= 5000;
  const canProceed = (stepIndex: number): boolean => {
    switch (stepIndex) {
      case 0: return formData.draftType !== '';
      case 1: return teamCountValid && rosterValid && formData.userName.trim() !== '' && formData.teamName.trim() !== '';
      case 2: return !tierValidation?.errors.length && budgetValid && (!formData.useCustomFormat || !!customPricing) && !isInfeasible && leagueRulesErrors(leagueRules, parseInt(formData.timeLimit) || 0).length === 0;
      case 3: return true;
      default: return false;
    }
  };

  const goNext = () => {
    if (canProceed(step) && step < STEPS.length - 1) {
      setStep(step + 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };
  const goBack = () => {
    if (step > 0) {
      setStep(step - 1);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      setShowTemplates(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // ─── Submit ─────────────────────────────────────────────────────────
  const handleCreateDraft = async () => {
    const userNameCheck = validateName(formData.userName, { fieldLabel: 'Your name', maxLength: 50 });
    if (!userNameCheck.ok) { notify.warning('Invalid name', userNameCheck.reason!); return; }
    const teamNameCheck = validateName(formData.teamName, { fieldLabel: 'Team name', maxLength: 50 });
    if (!teamNameCheck.ok) { notify.warning('Invalid team name', teamNameCheck.reason!); return; }
    if (formData.description) {
      const descCheck = validateName(formData.description, { fieldLabel: 'Description', maxLength: 500, allowEmpty: true });
      if (!descCheck.ok) { notify.warning('Invalid description', descCheck.reason!); return; }
    }

    if (!formData.userName.trim() || !formData.teamName.trim()) {
      notify.warning("Missing Information", "Please enter both your name and team name");
      return;
    }
    if (formData.useCustomFormat && !customPricing) {
      notify.warning("Missing Draft Pool", "Please upload a CSV file or paste a Google Sheets link");
      return;
    }
    const teamsCount = parseInt(formData.maxTeams);
    if (!Number.isFinite(teamsCount) || teamsCount < 2 || teamsCount > 32) {
      notify.warning("Invalid Team Count", "Number of teams must be between 2 and 32");
      return;
    }
    const pokemonCount = formData.draftType === 'tiered' ? tierRosterSize : parseInt(formData.pokemonPerTeam);
    const minPokemon = formData.draftType === "auction" ? 1 : formData.draftType === 'tiered' ? 1 : 6;
    if (!Number.isFinite(pokemonCount) || pokemonCount < minPokemon || pokemonCount > 30) {
      notify.warning(
        "Invalid Pokemon Count",
        `Pokemon per team must be between ${minPokemon} and 30${formData.draftType !== "auction" ? " for points and tiered drafts" : ""}`,
      );
      return;
    }
    if (tierValidation && !tierValidation.valid) {
      notify.warning('Invalid Tier Caps', tierValidation.errors[0]);
      return;
    }
    const budget = parseInt(formData.budgetPerTeam);
    if (!Number.isFinite(budget) || budget < 10 || budget > 5000) {
      notify.warning("Invalid Budget", "Budget per team must be between 10 and 5000 points");
      return;
    }
    if (feasibility && !feasibility.ok) {
      notify.warning("Check your draft settings", feasibility.issues[0].message);
      return;
    }
    const ruleErrors = leagueRulesErrors(leagueRules, parseInt(formData.timeLimit) || 0);
    if (ruleErrors.length > 0) {
      notify.warning("Check the league rules", ruleErrors[0]);
      return;
    }
    const weeks = parseInt(formData.leagueWeeks);
    if (formData.createLeague && (!Number.isFinite(weeks) || weeks < 1 || weeks > 52)) {
      notify.warning("Invalid Season Length", "Season length must be between 1 and 52 weeks");
      return;
    }

    if (!user?.id) {
      notify.error("Sign in required", "Please sign in again — your session has expired.");
      return;
    }

    if (passwordLost && !formData.isPublic) {
      setPasswordLost(false);
      notify.warning("The room password was not kept", "Type it again, or press Create once more to make the room without a password.");
      return;
    }

    setIsCreating(true);
    try {
      // Server-side route: bypasses RLS via service role key + Clerk auth().
      // Keeps creation available even if the native Clerk → Supabase bridge
      // is temporarily unavailable or misconfigured.
      const request = {
        name: `${formData.userName}'s Draft`,
        hostName: formData.userName,
        teamName: formData.teamName,
        settings: {
          maxTeams: parseInt(formData.maxTeams),
          draftType: formData.draftType as "tiered" | "points" | "auction",
          timeLimit: parseInt(formData.timeLimit),
          pokemonPerTeam: pokemonCount,
          budgetPerTeam: parseInt(formData.budgetPerTeam),
          formatId: customPricing ? "custom" : formData.formatId,
          scoringSystem: formData.draftType === "tiered" ? "tiered" : "budget",
          tierConfig: formData.draftType === "tiered" ? { tiers: tierConfig } : undefined,
          createLeague: formData.createLeague,
          splitIntoConferences: formData.splitIntoConferences,
          leagueWeeks: parseInt(formData.leagueWeeks),
          ...leagueRulesPayload(leagueRules, parseInt(formData.timeLimit) || 0, formData.draftType === "auction", !!customPricing),
        },
        isPublic: formData.isPublic,
        description: formData.description || null,
        tags: formData.tags
          ? formData.tags.split(",").map((t) => t.trim()).filter(Boolean)
          : null,
        password: !formData.isPublic && formData.password ? formData.password : null,
        customFormat: customPricing
          ? {
              name: `${formData.userName}'s Custom Format`,
              description: formData.description || "Custom Pokemon pricing format",
              pokemonPricing: customPricing,
            }
          : undefined,
      };
      const attempt = attemptToken(user.id, CREATE_FORM);
      const res = await fetch("/api/draft/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...request, attempt }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.pending) { notify.info("Almost there", data.error); setIsCreating(false); return; }
        throw new Error(data.error || `Draft creation failed (HTTP ${res.status})`);
      }
      const { roomCode } = (await res.json()) as { roomCode: string };

      try {
        analytics.draftCreated({
          draftId: roomCode.toLowerCase(),
          format: customPricing ? "custom" : formData.formatId,
          draftType: formData.draftType,
          teamCount: parseInt(formData.maxTeams),
        });
      } catch { /* analytics failure is non-fatal */ }

      grantDraftAccess(roomCode, true);
      notify.success("Draft Created!", `Room ${roomCode} is ready for players`);
      attemptDone(user.id, CREATE_FORM, attempt);
      clearSent(account, CREATE_FORM, unsent);
      router.push(
        `/draft/${roomCode.toLowerCase()}?isHost=true`,
      );
    } catch (error) {
      log.error("Failed to create draft:", error);
      notify.error(
        "Failed to Create Draft",
        friendlyError(error, "Failed to create draft room. Please try again."),
      );
      setIsCreating(false); // not after a success: a second tap while the room opens would make another one
    }
  };

  const renderFeasibilityNotice = () => (feasibility ? (
    <>
      {!feasibility.ok && (
        <div role="alert" className="p-3 rounded-lg border border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/30 text-sm text-red-800 dark:text-red-200 space-y-1">
          <p className="font-medium">Check your draft settings</p>
          {feasibility.issues.map((issue) => <p key={issue.message} className="text-xs">{issue.message}</p>)}
        </div>
      )}
      {feasibility.warnings.length > 0 && (
        <div role="status" className="p-3 rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-900 dark:bg-amber-950/30 text-sm text-amber-800 dark:text-amber-200 space-y-1">
          {feasibility.warnings.map((warning) => <p key={warning.message} className="text-xs">{warning.message}</p>)}
        </div>
      )}
    </>
  ) : null);

  // ═══════════════════════════════════════════════════════════════════════
  //  STEP RENDERERS
  // ═══════════════════════════════════════════════════════════════════════

  const renderStep0_DraftType = () => (
    <div className="space-y-6">
      {/* Draft type selection */}
      <div className="space-y-3">
        <h3 className="font-semibold text-foreground">Choose your draft format</h3>
        <div className="grid gap-3">
          {DRAFT_TYPES.map((opt) => {
            const isSelected = formData.draftType === opt.value;
            return (
              <div
                key={opt.value}
                className={`relative flex flex-col gap-2 p-3 sm:p-4 rounded-xl border-2 transition-all text-left ${
                  isSelected
                    ? "border-primary bg-primary/5"
                    : "border-border bg-card hover:border-primary/40 hover:bg-muted/50"
                }`}
              >
                <button
                  type="button"
                  className="absolute inset-0 cursor-pointer rounded-xl focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={opt.title}
                  aria-describedby={`description-${opt.value}`}
                  aria-pressed={isSelected}
                  onClick={() => handleInputChange("draftType", opt.value)}
                />
                {isSelected && (
                  <div className="pointer-events-none absolute top-3 right-3">
                    <div className="w-6 h-6 rounded-full bg-primary flex items-center justify-center">
                      <Check className="h-4 w-4 text-primary-foreground" />
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-3">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                    isSelected ? "bg-primary/15" : "bg-primary/10"
                  }`}>
                    <opt.icon className={`h-5 w-5 ${isSelected ? "text-primary" : "text-primary/70"}`} />
                  </div>
                  <div>
                    <div className="font-semibold flex items-center gap-1 pr-6">
                      {opt.title}
                      <FormatExplainer className="relative -my-3 h-11 w-11 shrink-0 justify-center" formatKey={opt.value === 'points' ? 'points-budget' : opt.value === 'auction' ? 'auction-draft' : 'tiered'} />
                    </div>
                    <div className="flex items-center gap-2">
                      {opt.badge ? (
                        <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                          {opt.badge}
                        </Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">{opt.subtitle}</span>
                      )}
                    </div>
                  </div>
                </div>

                <p id={`description-${opt.value}`} className="text-sm text-muted-foreground">
                  {opt.desc}
                </p>

                <p className="hidden sm:block text-xs text-foreground/70 italic">
                  {opt.example}
                </p>

                <p className="hidden sm:block text-xs font-medium text-primary">
                  {opt.bestFor}
                </p>
              </div>
            );
          })}
        </div>
        <details>
          <summary className="cursor-pointer py-3 text-sm font-medium text-primary">Compare draft formats</summary>
          <DraftTypeComparison className="mt-3" />
        </details>
      </div>
    </div>
  );

  const renderStep1_Setup = () => (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Just the basics — who are you and how big is the draft?
      </p>

      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="userName" className="text-sm font-medium">Your Name</Label>
            <Input
              id="userName"
              placeholder="Enter your name"
              value={formData.userName}
              onChange={(e) => { nameTouched.current = true; handleInputChange("userName", e.target.value); }}
              aria-required="true"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="teamName" className="text-sm font-medium">Team Name</Label>
            <Input
              id="teamName"
              placeholder="e.g. Team Rocket"
              value={formData.teamName}
              onChange={(e) => handleInputChange("teamName", e.target.value)}
              aria-required="true"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="maxTeams" className="text-sm font-medium">Number of Teams</Label>
            <div className="flex flex-wrap gap-1.5">
              {[2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 20].map((n) => {
                const active = parseInt(formData.maxTeams) === n;
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() => handleInputChange("maxTeams", String(n))}
                    aria-pressed={active}
                    className={`min-h-11 min-w-11 px-2.5 rounded-lg text-sm font-medium border transition-colors ${
                      active
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-background hover:bg-muted border-border"
                    }`}
                  >
                    {n}
                    {n === 4 && " ★"}
                  </button>
                );
              })}
            </div>
            <Input
              id="maxTeams"
              type="text"
              inputMode="numeric"
              min={2}
              max={32}
              value={formData.maxTeams}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, "");
                if (v === "") { handleInputChange("maxTeams", ""); return; }
                const n = Math.min(32, parseInt(v));
                handleInputChange("maxTeams", String(n));
              }}
              placeholder="2 - 32"
              aria-label="Number of teams"
            />
            <p className={teamCountValid ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>Enter 2 to 32 teams</p>
          </div>

          <div className="space-y-2">
            <Label htmlFor="pokemonPerTeam" className="text-sm font-medium">Pokemon per Team</Label>
            {formData.draftType === 'tiered' ? (
              <div className="rounded-lg border border-primary/20 bg-primary/5 p-4">
                <div className="text-2xl font-bold text-foreground">{tierRosterSize}</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  Derived from the per-tier roster caps you will set in Rules.
                </p>
              </div>
            ) : <>
              <div className="flex flex-wrap gap-1.5">
              {[6, 9, 11, 12, 15, 18, 24].map((n) => {
                const active = parseInt(formData.pokemonPerTeam) === n;
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() => handleInputChange("pokemonPerTeam", String(n))}
                    aria-pressed={active}
                    className={`min-h-11 min-w-11 px-2.5 rounded-lg text-sm font-medium border transition-colors ${
                      active
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-background hover:bg-muted border-border"
                    }`}
                  >
                    {n}
                    {n === 6 && formData.draftType !== "auction" && " ★"}
                  </button>
                );
              })}
              </div>
              <Input
              id="pokemonPerTeam"
              type="text"
              inputMode="numeric"
              min={formData.draftType === "auction" ? 1 : 6}
              max={30}
              value={formData.pokemonPerTeam}
              onChange={(e) => {
                const v = e.target.value.replace(/\D/g, "");
                if (v === "") { handleInputChange("pokemonPerTeam", ""); return; }
                const n = Math.min(30, parseInt(v));
                handleInputChange("pokemonPerTeam", String(n));
              }}
              placeholder={formData.draftType === "auction" ? "1 - 30" : "6 - 30"}
              aria-label="Pokemon per team"
              />
            </>}
            {!rosterValid && (
              <p className="text-xs text-destructive">
                Enter {formData.draftType === "auction" ? 1 : 6} to 30 Pokémon per team
              </p>
            )}
          </div>
        </div>
      </div>
      {renderFeasibilityNotice()}
    </div>
  );

  const renderStep2_Rules = () => (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Choose which Pokemon are available and how much they cost.
      </p>

      {/* Format/Ruleset */}
      <div className="space-y-4">
        <h3 className="font-semibold text-foreground flex items-center gap-2 text-sm">
          <Shield className="h-4 w-4 text-primary" />
          Pokemon Format
        </h3>

        <Select value={formData.formatId} onValueChange={(v) => { handleInputChange("formatId", v); handleInputChange("useCustomFormat", false); setCustomPricing(null); }}>
          <SelectTrigger aria-label="Pokemon Format" className="h-auto min-h-11 whitespace-normal text-left [&>span]:line-clamp-2"><SelectValue placeholder="Select format" /></SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel>Popular</SelectLabel>
              {popularFormats.map((f) => (
                <SelectItem key={f.id} value={f.id}>
                  {getCategoryIcon(f.category)} {f.shortName}
                  {f.meta.isOfficial && " ⭐"}
                </SelectItem>
              ))}
            </SelectGroup>
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>All Formats</SelectLabel>
              {OFFERED_FORMATS.filter((f) => !popularFormats.some((p) => p.id === f.id)).map((f) => (
                <SelectItem key={f.id} value={f.id}>
                  {getCategoryIcon(f.category)} {f.shortName}
                  {f.meta.isOfficial && " ⭐"}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        {/* Format info — compact */}
        {selectedFormat && !customPricing && (
          <div className="p-3 bg-muted/50 rounded-lg text-sm">
            <div className="flex flex-wrap items-center gap-2 justify-between mb-1.5">
              <span className="font-medium flex items-center gap-1.5">
                {selectedFormat.name}
                {selectedFormat.id.includes('reg-h') && <FormatExplainer className="h-11 w-11 justify-center shrink-0" formatKey="regulation-h" />}
              </span>
              <Badge className={`text-xs ${getDifficultyColor(selectedFormat.meta.complexity)}`}>
                {selectedFormat.meta.complexity <= 2 ? "Simple" : selectedFormat.meta.complexity <= 3 ? "Medium" : "Complex"}
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground mb-2">{selectedFormat.description}</p>
            <div className="flex flex-wrap gap-1.5 text-xs">
              <span className="px-2 py-0.5 bg-background rounded border">Cost {selectedFormat.costConfig.minCost}–{selectedFormat.costConfig.maxCost}</span>
              {!!selectedFormat.ruleset.allowedPokemon?.length && (
                <span className="px-2 py-0.5 bg-blue-100 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300 rounded">
                  {selectedFormat.ruleset.allowedPokemon.length} eligible species
                </span>
              )}
              {selectedFormat.ruleset.legendaryPolicy === "banned" && (
                <span className="px-2 py-0.5 bg-red-100 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded">No Legendaries</span>
              )}
              {selectedFormat.ruleset.mythicalPolicy === "banned" && (
                <span className="px-2 py-0.5 bg-red-100 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded">No Mythicals</span>
              )}
              {selectedFormat.ruleset.paradoxPolicy === "banned" && (
                <span className="px-2 py-0.5 bg-red-100 dark:bg-red-900/20 text-red-700 dark:text-red-300 rounded">No Paradox</span>
              )}
            </div>
          </div>
        )}

        {/* Usage-based pricing templates */}
        {!customPricing && (availableTemplates.length > 0 || allTemplates.length > 0) && (
          <details className="space-y-3">
            <summary className="cursor-pointer py-3 text-sm font-medium text-primary">Quick Start Pricing</summary>
            <p className="text-xs text-muted-foreground">
              Use a community pricing template based on competitive usage rates. Higher usage = higher cost.
            </p>
            <div className="grid gap-2">
              {(availableTemplates.length > 0 ? availableTemplates : allTemplates).map((template) => (
                <button
                  key={template.id}
                  type="button"
                  onClick={() => applyUsageTemplate(template)}
                  className="flex items-start gap-3 p-3 rounded-lg border border-border bg-card hover:border-primary/40 hover:bg-muted/50 transition-all text-left group"
                >
                  <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0 mt-0.5 group-hover:bg-primary/15">
                    <Trophy className="h-4 w-4 text-primary/70" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium">{template.name}</span>
                      <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                        {template.lastUpdated}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">{template.description}</p>
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {template.tiers.filter(t => t.pokemon.length > 0).map((tier) => (
                        <span
                          key={tier.name}
                          className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground"
                        >
                          {tier.name}: {tier.cost}pts ({tier.pokemon.length})
                        </span>
                      ))}
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0 mt-1 group-hover:text-primary transition-colors" />
                </button>
              ))}
            </div>
          </details>
        )}

        {/* Show applied template info */}
        {customPricing && selectedTemplateId && (
          <div className="p-3 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 rounded-lg">
            <div className="flex items-center justify-between">
              <p className="text-sm text-green-800 dark:text-green-200 flex items-center gap-2">
                <Check className="h-4 w-4" />
                Usage template applied ({Object.keys(customPricing).length} Pokemon priced)
              </p>
              <button
                type="button"
                onClick={clearUsageTemplate}
                className="text-xs text-green-700 dark:text-green-300 hover:text-green-900 dark:hover:text-green-100 underline"
              >
                Remove
              </button>
            </div>
            <p className="text-xs text-green-700 dark:text-green-300 mt-1">
              Unlisted Pokemon default to {getDefaultTierCost(USAGE_PRICING_TEMPLATES.find(t => t.id === selectedTemplateId)!)} pts
            </p>
          </div>
        )}

        {/* Custom format upload — collapsed by default */}
        <details className="group">
          <summary className="py-3 text-sm font-medium text-primary cursor-pointer hover:text-foreground transition-colors">
            Import CSV or Google Sheets
          </summary>
          <div className="mt-3">
            <CSVUpload
              onPricingParsed={(pricing, _stats, extra) => {
                setCustomPricing(pricing);
                handleInputChange("useCustomFormat", true);
                if (formData.draftType === 'tiered' && extra?.tiers?.length) {
                  const imported = tierInfoToDefinitions(extra.tiers, Math.max(tierRosterSize, extra.tiers.length));
                  setTierConfig(imported);
                  handleInputChange('pokemonPerTeam', String(getTierRosterSize(imported)));
                }
              }}
              onClear={() => {
                setCustomPricing(null);
                handleInputChange("useCustomFormat", false);
              }}
            />
          </div>
        </details>

        {customPricing && !selectedTemplateId && (
          <div className="p-3 bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 rounded-lg">
            <p className="text-sm text-green-800 dark:text-green-200 flex items-center gap-2">
              <Check className="h-4 w-4" />
              Custom format loaded ({Object.keys(customPricing).length} Pokemon)
            </p>
          </div>
        )}
      </div>

      {/* Budget & Timer */}
      <div className={formData.draftType === 'tiered' ? 'grid grid-cols-1 gap-4' : 'grid grid-cols-1 sm:grid-cols-2 gap-4'}>
        {formData.draftType !== 'tiered' && (
        <div className="space-y-2">
          <Label htmlFor="budgetPerTeam" className="text-sm font-medium">
            Budget per Team
            <span className="text-xs text-muted-foreground ml-1">
              {formData.draftType === "tiered" ? "(tier points)" : "(draft points)"}
            </span>
          </Label>
          <div className="flex flex-wrap gap-1.5">
            {[50, 75, 100, 120, 150, 200, 300, 500].map((n) => {
              const active = parseInt(formData.budgetPerTeam) === n;
              return (
                <button
                  key={n}
                  type="button"
                  onClick={() => handleInputChange("budgetPerTeam", String(n))}
                  aria-pressed={active}
                  className={`min-h-11 min-w-11 px-2.5 rounded-lg text-sm font-medium border transition-colors ${
                    active
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-background hover:bg-muted border-border"
                  }`}
                >
                  {n}
                  {n === 100 && " ★"}
                </button>
              );
            })}
          </div>
          <Input
            id="budgetPerTeam"
            type="text"
            inputMode="numeric"
            min={10}
            max={5000}
            value={formData.budgetPerTeam}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, "");
              if (v === "") { handleInputChange("budgetPerTeam", ""); return; }
              const n = Math.min(5000, parseInt(v));
              handleInputChange("budgetPerTeam", String(n));
            }}
            placeholder="10 - 5000"
            aria-label="Budget per team in points"
          />
          <p className={budgetValid ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>Enter 10 to 5000 points</p>
        </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="timeLimit" className="text-sm font-medium">Pick Time Limit</Label>
          <Select value={formData.timeLimit} onValueChange={(v) => handleInputChange("timeLimit", v)}>
            <SelectTrigger id="timeLimit"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="0">No limit (default)</SelectItem>
              {/* Older templates use 30 s / 90 s: keep their value selectable. */}
              {formData.timeLimit !== "0" && !PICK_TIMER_PRESETS.some((p) => String(p.value) === formData.timeLimit) && (
                <SelectItem value={formData.timeLimit}>{formatTimeLimit(formData.timeLimit)}</SelectItem>
              )}
              {PICK_TIMER_PRESETS.map((p) => (
                <SelectItem key={p.value} value={String(p.value)}>{p.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">How long each player has to pick</p>
        </div>
      </div>

      <LeagueRulesFields
        value={leagueRules}
        onChange={setLeagueRules}
        timeLimit={parseInt(formData.timeLimit) || 0}
        isAuction={formData.draftType === "auction"}
        formatId={formData.formatId}
        customPool={!!customPricing}
      />

      {renderFeasibilityNotice()}

      {/* Export format — subtle link */}
      {selectedFormat && !customPricing && (
        <button
          type="button"
          onClick={handleExportFormat}
          disabled={isExporting}
          className="min-h-11 text-xs text-muted-foreground hover:text-primary transition-colors flex items-center gap-1"
        >
          <Download className="h-3 w-3" />
          {isExporting ? `Exporting... ${exportProgress}%` : "Export this format's Pokemon list as CSV"}
        </button>
      )}

      {/* Tier config (only for tiered drafts) */}
      {formData.draftType === "tiered" && (
        <div className="space-y-3 sm:p-4 sm:bg-muted/50 rounded-lg">
          <div className="flex flex-wrap items-center justify-between">
            <h3 className="font-semibold text-foreground flex items-center gap-2 text-sm">
              <Zap className="h-4 w-4 text-primary" />
              Tier Configuration
            </h3>
            <div className="flex gap-2">
              <button type="button" onClick={() => { setTierConfig(DEFAULT_TIER_CONFIG); handleInputChange('pokemonPerTeam', String(getTierRosterSize(DEFAULT_TIER_CONFIG))); }} className="min-h-11 px-2 text-xs text-muted-foreground hover:text-foreground underline">
                Reset
              </button>
              <button
                type="button"
                disabled={tierConfig.length >= 12}
                onClick={() => {
                  const name = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ").find(
                    letter => !tierConfig.some(tier => tier.name === letter)
                  )
                  if (!name) return
                  let minCost = 0
                  while (tierConfig.some(tier => tier.minCost === minCost)) minCost++
                  const newTier: TierDefinition = {
                    name,
                    label: `Tier ${name}`,
                    cost: 1,
                    minCost,
                    color: '#94a3b8',
                    slotsPerTeam: 0,
                  }
                  setTierConfig([...tierConfig, newTier])
                }}
                className="min-h-11 px-2 text-xs text-primary hover:underline disabled:opacity-50 font-medium"
              >
                + Add tier
              </button>
            </div>
          </div>

          <div className="lg:rounded-lg lg:border lg:overflow-x-auto">
            <table className="w-full max-lg:block lg:min-w-[680px] text-sm">
              <thead className="hidden lg:table-header-group bg-muted/60">
                <tr>
                  <th className="text-left px-3 py-2 font-medium text-xs text-muted-foreground w-16">Tier</th>
                  <th className="text-left px-3 py-2 font-medium text-xs text-muted-foreground">Label</th>
                  <th className="text-center px-3 py-2 font-medium text-xs text-muted-foreground w-28">
                    Format Cost &ge;
                    <span className="block text-[10px] font-normal">(classifies pokemon)</span>
                  </th>
                  <th className="text-center px-3 py-2 font-medium text-xs text-muted-foreground w-28">
                    Slots / Team
                    <span className="block text-[10px] font-normal">(hard cap)</span>
                  </th>
                  <th className="text-center px-3 py-2 font-medium text-xs text-muted-foreground w-32">
                    Tier Points
                    <span className="block text-[10px] font-normal">(shown in pool)</span>
                  </th>
                  <th className="w-8" />
                </tr>
              </thead>
              <tbody className="max-lg:block max-lg:space-y-3">
                {tierConfig.map((tier, i) => (
                  <tr key={i} className="max-lg:grid max-lg:grid-cols-[4rem_1fr_auto] max-lg:gap-2 max-lg:rounded-xl max-lg:border max-lg:bg-card max-lg:p-3 lg:border-t">
                    <td className="min-w-0 lg:px-3 lg:py-2">
                      <span className="block text-xs text-muted-foreground lg:hidden">Tier</span>
                      <input
                        aria-label={`Tier for row ${i + 1}`}
                        className="w-full lg:w-10 text-center rounded border border-border bg-background px-1 min-h-11 text-sm font-bold"
                        style={{ color: tier.color }}
                        value={tier.name}
                        maxLength={8}
                        onChange={(e) => {
                          const next = [...tierConfig]; next[i] = { ...next[i], name: e.target.value.toUpperCase() }; setTierConfig(next);
                        }}
                      />
                    </td>
                    <td className="min-w-0 lg:px-3 lg:py-2">
                      <span className="block text-xs text-muted-foreground lg:hidden">Label</span>
                      <input
                        aria-label={`Label for row ${i + 1}`}
                        className="w-full rounded border border-border bg-background px-2 min-h-11 text-sm"
                        value={tier.label}
                        onChange={(e) => {
                          const next = [...tierConfig]; next[i] = { ...next[i], label: e.target.value }; setTierConfig(next);
                        }}
                      />
                    </td>
                    <td className="max-lg:col-span-3 max-lg:flex max-lg:items-center max-lg:justify-between lg:px-3 lg:py-2 lg:text-center">
                      <span className="block text-xs text-muted-foreground lg:hidden">Minimum format cost</span>
                      <input
                        aria-label={`Minimum format cost for row ${i + 1}`}
                        type="number"
                        inputMode="numeric"
                        className="w-16 text-center rounded border border-border bg-background px-1 min-h-11 text-sm"
                        value={tier.minCost}
                        min={0}
                        onChange={(e) => {
                          const next = [...tierConfig]; next[i] = { ...next[i], minCost: parseInt(e.target.value) || 0 }; setTierConfig(next);
                        }}
                      />
                    </td>
                    <td className="max-lg:col-span-3 max-lg:flex max-lg:items-center max-lg:justify-between lg:px-3 lg:py-2 lg:text-center">
                      <span className="block text-xs text-muted-foreground lg:hidden">Slots per team</span>
                      <div className="flex items-center justify-center gap-1">
                        <button
                          type="button"
                          className="h-11 w-11 cursor-pointer rounded-md border border-border text-base hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          aria-label={`Remove one ${tier.label} slot`}
                          onClick={() => {
                            if (tier.slotsPerTeam <= 0) return;
                            const next = [...tierConfig];
                            next[i] = { ...next[i], slotsPerTeam: tier.slotsPerTeam - 1 };
                            setTierConfig(next);
                            handleInputChange('pokemonPerTeam', String(getTierRosterSize(next)));
                          }}
                        >&minus;</button>
                        <span className="w-8 text-center font-mono text-base font-bold">{tier.slotsPerTeam}</span>
                        <button
                          type="button"
                          className="h-11 w-11 cursor-pointer rounded-md border border-border text-base hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          aria-label={`Add one ${tier.label} slot`}
                          onClick={() => {
                            if (tierRosterSize >= 30) return;
                            const next = [...tierConfig];
                            next[i] = { ...next[i], slotsPerTeam: tier.slotsPerTeam + 1 };
                            setTierConfig(next);
                            handleInputChange('pokemonPerTeam', String(getTierRosterSize(next)));
                          }}
                        >+</button>
                      </div>
                    </td>
                    <td className="max-lg:col-span-3 max-lg:flex max-lg:items-center max-lg:justify-between lg:px-3 lg:py-2 lg:text-center">
                      <span className="block text-xs text-muted-foreground lg:hidden">Tier points</span>
                      <div className="flex items-center justify-center gap-1">
                        <button type="button" aria-label={`Decrease ${tier.label} points`} className="h-11 w-11 cursor-pointer rounded-md border border-border text-sm leading-none hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => { if (tier.cost <= 1) return; const next = [...tierConfig]; next[i] = { ...next[i], cost: tier.cost - 1 }; setTierConfig(next); }}
                        >&minus;</button>
                        <span className="w-6 text-center font-mono font-bold">{tier.cost}</span>
                        <button type="button" aria-label={`Increase ${tier.label} points`} className="h-11 w-11 cursor-pointer rounded-md border border-border text-sm leading-none hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => { const next = [...tierConfig]; next[i] = { ...next[i], cost: tier.cost + 1 }; setTierConfig(next); }}
                        >+</button>
                      </div>
                    </td>
                    <td className="max-lg:col-start-3 max-lg:row-start-1 max-lg:self-end lg:px-3 lg:py-2 lg:text-center">
                      {tierConfig.length > 1 && (
                        <button type="button" aria-label={`Remove ${tier.label}`} className="h-11 w-11 cursor-pointer rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive transition-colors"
                          onClick={() => { const next = tierConfig.filter((_, j) => j !== i); setTierConfig(next); handleInputChange('pokemonPerTeam', String(getTierRosterSize(next))); }}
                        >&times;</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">
            Each team has <strong>{tierRosterSize}</strong> slots. A Pokémon belongs to the highest tier whose minimum cost it meets.
          </p>
          {tierValidation && !tierValidation.valid && (
            <p role="alert" className="text-sm text-destructive">{tierValidation.errors[0]}</p>
          )}
        </div>
      )}
    </div>
  );

  const renderStep3_Review = () => {
    const draftTypeInfo = DRAFT_TYPES.find(d => d.value === formData.draftType);

    return (
      <div className="space-y-6">
        {renderFeasibilityNotice()}
        {/* Summary card */}
        <div className="p-3 sm:p-5 [overflow-wrap:anywhere] bg-primary/5 rounded-xl border border-primary/10 space-y-4">
          <h3 className="font-semibold text-lg text-foreground">Draft Summary</h3>

          <div className="grid grid-cols-2 gap-3 text-sm">
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">Host</div>
              <div className="font-medium">{formData.userName}</div>
            </div>
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">Team</div>
              <div className="font-medium">{formData.teamName}</div>
            </div>
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">Draft Type</div>
              <div className="font-medium flex items-center gap-1.5">
                {draftTypeInfo?.icon && <draftTypeInfo.icon className="h-4 w-4 text-primary" />}
                {draftTypeInfo?.title}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">Teams</div>
              <div className="font-medium">{formData.maxTeams} teams</div>
            </div>
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">Pokemon per Team</div>
              <div className="font-medium">{formData.draftType === 'tiered' ? tierRosterSize : formData.pokemonPerTeam}</div>
            </div>
            {formData.draftType !== 'tiered' && (
              <div className="space-y-1">
                <div className="text-xs text-muted-foreground">Budget</div>
                <div className="font-medium">{formData.budgetPerTeam} points</div>
              </div>
            )}
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">Pick Timer</div>
              <div className="font-medium">{formatTimeLimit(formData.timeLimit)}</div>
              {leagueRulesSummary(leagueRules, parseInt(formData.timeLimit) || 0, formData.draftType === "auction", !!customPricing).map((line) => (
                <div key={line} className="text-xs text-muted-foreground">{line}</div>
              ))}
            </div>
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">Format</div>
              <div className="font-medium">
                {customPricing && selectedTemplateId
                  ? USAGE_PRICING_TEMPLATES.find(t => t.id === selectedTemplateId)?.name || "Usage Template"
                  : customPricing
                    ? "Custom (CSV)"
                    : selectedFormat?.shortName || formData.formatId}
              </div>
            </div>
          </div>

          {formData.draftType === "tiered" && (
            <div className="pt-3 border-t border-primary/10">
              <div className="text-xs text-muted-foreground mb-2">Tiers</div>
              <div className="flex flex-wrap gap-2">
                {tierConfig.map((tier) => (
                  <Badge key={tier.name} variant="secondary" style={{ borderLeftColor: tier.color, borderLeftWidth: 3 }}>
                    {tier.name} &mdash; {tier.slotsPerTeam} slot{tier.slotsPerTeam === 1 ? '' : 's'}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Visibility: always shown, so the saved value is the one the host saw */}
        <div className="rounded-lg border p-4 space-y-3">
          <h4 className="text-sm font-medium flex items-center gap-2">
            <Eye className="h-4 w-4 text-muted-foreground" />
            Visibility
          </h4>
          <div className="flex items-start gap-3">
            <input
              type="checkbox"
              id="isPublic"
              checked={formData.isPublic}
              onChange={(e) => handleInputChange("isPublic", e.target.checked)}
              className="mt-1 h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
            />
            <div>
              <Label htmlFor="isPublic" className="text-sm font-medium cursor-pointer">
                Public draft
              </Label>
              <p className="text-xs text-muted-foreground mt-0.5">
                {formData.isPublic
                  ? "Listed on Watch Drafts. Anyone, signed in or not, can watch live (they can't pick)."
                  : "Off: private. Only people you give the code or link to can see the room."}
              </p>
            </div>
          </div>

          {!formData.isPublic && (
            <div className="space-y-2 ml-7">
              <Label htmlFor="password" className="text-sm font-medium">Password (optional)</Label>
              <Input
                id="password"
                type="password"
                placeholder="Protect your draft with a password"
                value={formData.password}
                onChange={(e) => handleInputChange("password", e.target.value)}
              />
            </div>
          )}

          {formData.isPublic && (
            <div className="space-y-3 ml-7">
              <div className="space-y-2">
                <Label htmlFor="description" className="text-sm font-medium">Description (optional)</Label>
                <textarea
                  id="description"
                  placeholder="e.g. 'High-level VGC tournament draft'"
                  value={formData.description}
                  onChange={(e) => handleInputChange("description", e.target.value)}
                  rows={2}
                  className="w-full px-3 py-2 bg-background border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="tags" className="text-sm font-medium flex items-center gap-1">
                  <Tag className="h-3 w-3" /> Tags (optional)
                </Label>
                <Input
                  id="tags"
                  placeholder="tournament, competitive, casual (comma-separated)"
                  value={formData.tags}
                  onChange={(e) => handleInputChange("tags", e.target.value)}
                />
              </div>
            </div>
          )}
        </div>

        {/* How it works */}
        <div className="p-4 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 rounded-lg">
          <div className="flex items-start gap-3">
            <Info className="h-5 w-5 text-blue-500 mt-0.5 shrink-0" />
            <div className="space-y-1.5">
              <p className="text-sm font-medium text-blue-900 dark:text-blue-100">
                What happens next?
              </p>
              <ol className="text-xs text-blue-800 dark:text-blue-200 space-y-1 list-decimal list-inside">
                <li>
                  {formData.isPublic
                    ? "A public room is created with a 6-character code. It is listed on Watch Drafts and anyone can spectate"
                    : "A private room is created with a 6-character code. It is not listed and only people with the code can see it"}
                </li>
                <li>Share the code with your friends so they can join</li>
                <li>You (the host) can start the draft once 2 or more teams have joined</li>
                <li>
                  {formData.draftType === "auction"
                    ? "Players nominate and bid on Pokemon in real-time"
                    : "Teams take turns picking Pokemon in snake order"}
                </li>
                <li>After all picks are made, create the season from the results page</li>
              </ol>
            </div>
          </div>
        </div>

        {/* Advanced settings (collapsed) */}
        <div className="rounded-lg border">
          <button
            type="button"
            onClick={() => setShowAdvanced(!showAdvanced)}
            className="w-full flex items-center justify-between p-4 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            <span>Advanced Settings</span>
            {showAdvanced ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {showAdvanced && (
            <div className="px-4 pb-4 space-y-5 border-t pt-4">
              {/* League settings */}
              <div className="space-y-3">
                <h4 className="text-sm font-medium flex items-center gap-2">
                  <Trophy className="h-4 w-4 text-muted-foreground" />
                  League Season
                </h4>
                <p className="text-xs text-muted-foreground">
                  After drafting, a round-robin league is created automatically with standings and match recording.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="leagueWeeks" className="text-sm font-medium">Season Length (weeks)</Label>
                    <div className="flex flex-wrap gap-1.5">
                      {[3, 4, 6, 8, 10, 12, 16].map((n) => {
                        const active = parseInt(formData.leagueWeeks) === n;
                        return (
                          <button
                            key={n}
                            type="button"
                            onClick={() => handleInputChange("leagueWeeks", String(n))}
                            aria-pressed={active}
                            className={`min-h-11 min-w-11 px-2.5 rounded-lg text-sm font-medium border transition-colors ${
                              active
                                ? "bg-primary text-primary-foreground border-primary"
                                : "bg-background hover:bg-muted border-border"
                            }`}
                          >
                            {n}
                            {n === 4 && " ★"}
                          </button>
                        );
                      })}
                    </div>
                    <Input
                      id="leagueWeeks"
                      type="text"
                      inputMode="numeric"
                      min={1}
                      max={52}
                      value={formData.leagueWeeks}
                      onChange={(e) => {
                        const v = e.target.value.replace(/\D/g, "");
                        if (v === "") { handleInputChange("leagueWeeks", ""); return; }
                        const n = Math.min(52, Math.max(1, parseInt(v)));
                        handleInputChange("leagueWeeks", String(n));
                      }}
                      placeholder="1 - 52"
                      aria-label="Season length in weeks"
                    />
                    <p className="text-xs text-muted-foreground">Any value from 1 to 52 weeks</p>
                  </div>
                </div>

                <div className="flex items-start gap-3 p-3 bg-card rounded-lg border">
                  <input
                    type="checkbox"
                    id="splitIntoConferences"
                    checked={formData.splitIntoConferences}
                    onChange={(e) => handleInputChange("splitIntoConferences", e.target.checked)}
                    disabled={parseInt(formData.maxTeams) < 4}
                    className="mt-1 h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary disabled:opacity-50"
                  />
                  <div>
                    <Label htmlFor="splitIntoConferences" className="text-sm font-medium cursor-pointer">
                      Split into 2 conferences
                    </Label>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {parseInt(formData.maxTeams) < 4
                        ? "Requires at least 4 teams"
                        : "Separate standings and schedules for Conference A and B"}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  // ═══════════════════════════════════════════════════════════════════════
  //  MAIN RENDER
  // ═══════════════════════════════════════════════════════════════════════

  const renderPreset = (preset: DraftTemplatePreset) => (
    <button
      key={preset.id}
      type="button"
      onClick={() => applyPresetTemplate(preset)}
      className="relative flex w-full flex-col gap-2 p-3 pr-9 sm:p-4 sm:pr-9 rounded-xl border border-border bg-card hover:border-primary/40 hover:bg-muted/50 hover:shadow-md transition-all text-left group"
    >
      {preset.recommended && (
        <Badge variant="default" className="absolute -top-2.5 right-3 text-[10px] px-2 py-0.5">
          Recommended
        </Badge>
      )}
      <div className="flex items-center gap-3">
        <span className="text-2xl" role="img" aria-hidden="true">{preset.icon}</span>
        <div>
          <div className="font-semibold text-sm">{preset.name}</div>
          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
            <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
              {preset.settings.maxTeams} teams
            </Badge>
            <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
              {preset.settings.draftType}
            </Badge>
            <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
              {preset.settings.pokemonPerTeam} pokemon
            </Badge>
          </div>
        </div>
      </div>
      <p className="text-xs text-muted-foreground leading-relaxed">
        {preset.description}
      </p>
      <ChevronRight className="absolute top-1/2 -translate-y-1/2 right-3 h-4 w-4 text-muted-foreground/40 group-hover:text-primary transition-colors" />
    </button>
  )

  return (
    <SidebarLayout>
      <div className="bg-background">
        <div className={cn("page-reading", SHOW_WHILE_RESTORING)}><LoadingLine text="Loading your setup…" /></div>
        <div className={cn("page-reading", HIDE_WHILE_RESTORING)}>
          {/* Header */}
          <div className="mb-6">
            <h1 className="page-title mb-1">
              Create Draft Room
            </h1>
            <p className="text-sm text-muted-foreground">
              Set up a Pokemon draft in a few quick steps.
            </p>
          </div>

          {restored && (
            <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted p-3 text-sm">
              <p>
                This is the setup you did not finish.
                {passwordLost && !formData.isPublic && " The room password is not kept: type it again on the Review step, or the room has none."}
              </p>
              <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => { saveUnsent(account, CREATE_FORM, null); onStartOver?.(); }}>Start over</Button>
            </div>
          )}

          {/* Template Selection */}
          {showTemplates && (
            <div className="space-y-6 mb-8">
              <div>
                <h2 className="font-semibold text-foreground mb-1">Quick Start</h2>
                <p className="text-xs text-muted-foreground">
                  Pick a template to pre-fill your settings, or build a custom draft from scratch.
                </p>
              </div>

              {DRAFT_TEMPLATE_PRESETS.filter(preset => preset.id === 'quick-draft').map(renderPreset)}

              <Button
                type="button"
                variant="outline"
                onClick={() => { setShowTemplates(false); setStep(0); }}
                className="w-full min-h-11 border-primary/40 text-primary"
              >
                <Zap className="h-4 w-4" />
                Custom Draft
                <ChevronRight className="h-4 w-4" />
              </Button>

              <Button
                type="button"
                variant="ghost"
                aria-expanded={showMorePresets}
                onClick={() => setShowMorePresets(open => !open)}
                className="w-full min-h-11"
              >
                More options
                {showMorePresets ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </Button>
              {showMorePresets && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {[...LEAGUE_PRESETS, ...DRAFT_TEMPLATE_PRESETS]
                    .filter(preset => preset.id !== 'quick-draft')
                    .map(renderPreset)}
                </div>
              )}
            </div>
          )}

          {/* Step indicator */}
          {!showTemplates && (<>
          <div className="flex items-center gap-1 mb-4">
            {STEPS.map((s, i) => (
              <div key={s.id} className="flex items-center gap-1 flex-1 last:flex-none">
                <button
                  type="button"
                  onClick={() => {
                    // Allow clicking back to completed steps
                    if (i < step) setStep(i);
                  }}
                  disabled={i >= step}
                  aria-current={i === step ? "step" : undefined}
                  aria-label={s.label}
                  className={`flex flex-col sm:flex-row min-h-11 min-w-11 items-center justify-center gap-1 sm:gap-2 text-xs sm:text-sm font-medium transition-colors ${
                    i === step
                      ? "text-primary"
                      : i < step
                        ? "text-foreground cursor-pointer hover:text-primary"
                        : "text-muted-foreground"
                  }`}
                >
                  <div className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-all ${
                    i === step
                      ? "border-primary bg-primary text-primary-foreground"
                      : i < step
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-muted-foreground/30 text-muted-foreground"
                  }`}>
                    {i < step ? <Check className="h-3.5 w-3.5" /> : i + 1}
                  </div>
                  <span>{s.label}</span>
                </button>
                {i < STEPS.length - 1 && (
                  <div className={`flex-1 h-0.5 rounded ${i < step ? "bg-primary" : "bg-border"}`} />
                )}
              </div>
            ))}
          </div>

          {/* Step content */}
          <Card className="shadow-sm">
            <CardContent className="p-[var(--card-pad)]">
              {step === 0 && renderStep0_DraftType()}
              {step === 1 && renderStep1_Setup()}
              {step === 2 && renderStep2_Rules()}
              {step === 3 && renderStep3_Review()}
              {step === STEPS.length - 1 && late && !user && (
                <p role="alert" className="mt-4 text-sm text-destructive">
                  We can&apos;t check your account: the sign-in service does not answer. Your setup is kept in this browser, except for a password. Check your connection, or allow this site in your blocker, then try again.
                </p>
              )}
              {step < STEPS.length - 1 && !canProceed(step) && (
                <p role="status" className="mt-4 text-sm text-muted-foreground">
                  {step === 0 ? "Choose a draft type to continue."
                    : step === 1 ? "Enter your name, a team name, and valid team and roster sizes to continue."
                    : "Fix the points, pool or league rules above to continue."}
                </p>
              )}
            </CardContent>

            <CardFooter className="gap-2 [&>button]:min-h-11">
              <Button variant="outline" onClick={goBack} className="sm:flex-1">
                <ChevronLeft className="h-4 w-4" />
                {step === 0 ? "Templates" : "Back"}
              </Button>

              {step < STEPS.length - 1 ? (
                <Button onClick={goNext} disabled={!canProceed(step)} className="flex-1">
                  Next
                  <ChevronRight className="h-4 w-4 ml-1" />
                </Button>
              ) : late && !user ? (
                <Button onClick={() => window.location.reload()} className="flex-1">Try again</Button>
              ) : (
                <Button
                  onClick={handleCreateDraft}
                  disabled={!user || !formData.userName.trim() || !formData.teamName.trim() || isCreating || isInfeasible}
                  className="flex-1 px-2 sm:px-4 whitespace-normal h-auto"
                >
                  {isCreating ? "Creating..." : user ? "Create Draft Room" : "Checking your account…"}
                </Button>
              )}
            </CardFooter>
          </Card>
          </>)}
        </div>
      </div>
    </SidebarLayout>
  );
}

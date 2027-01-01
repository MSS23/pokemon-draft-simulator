'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, Check, Info } from 'lucide-react'
import { InviteShareButton } from '@/components/draft/InviteShareButton'
import { HQCard, HQ_SELECT, LoadingLine } from '@/components/team-hq/ui'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAuth } from '@/contexts/AuthContext'
import { useLate } from '@/hooks/useLate'
import { analytics } from '@/lib/analytics'
import { attemptDone, attemptToken } from '@/lib/create-attempt'
import { validateDiscordWebhookUrl } from '@/lib/discord-webhook'
import { grantDraftAccess } from '@/lib/draft-access'
import { checkDraftFeasibility } from '@/lib/draft-feasibility'
import { getFormatById } from '@/lib/formats'
import {
  fitTimer, newWizard, readWizard, wizardRequest, wizardRoster, wizardTimers, WIZARD_BUDGET, WIZARD_DRAFT_TYPES, WIZARD_FORMATS, WIZARD_NAME_MAX,
  WIZARD_PLATFORMS, WIZARD_ROSTER, WIZARD_ROSTERS, WIZARD_TEAMS, type WizardState, type WizardStep,
} from '@/lib/league-wizard'
import { fetchPokemonForFormat } from '@/lib/pokemon-api'
import { validateName } from '@/lib/profanity'
import { minimumFillBudget, suggestedBudget } from '@/lib/seo/format-content'
import { HIDE_WHILE_RESTORING, setRestoring, SHOW_WHILE_RESTORING } from '@/lib/restoring'
import { cn } from '@/lib/utils'
import { claimWizard, savedWizardOwner, saveWizard, WIZARD_KEY } from '@/lib/wizard-storage'

const STEPS = ['Format', 'Draft', 'Invite'] as const
const HEADINGS = ['Which rules do you play?', 'How do you draft?', 'Invite your coaches'] as const
const FIELD = 'h-11 text-base sm:text-sm'

function Choices<T extends string>({ legend, options, value, onChange, className }: {
  legend: string
  options: readonly { id: T; title: string; text: string }[]
  value: T
  onChange: (id: T) => void
  className?: string
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      <div className={cn('grid gap-2', className)}>
        {options.map(o => (
          <label key={o.id} className={cn('relative flex min-h-14 cursor-pointer items-start gap-3 rounded-lg border px-3 py-2 sm:min-h-16 sm:py-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring', o.id === value ? 'border-primary bg-primary/5' : 'hover:bg-muted/50')}>
            <input type="radio" name={legend} value={o.id} checked={o.id === value} onChange={() => onChange(o.id)} className="mt-1 h-4 w-4 shrink-0 accent-[hsl(var(--primary))] dark:[color-scheme:dark]" />
            <span className="min-w-0">
              <span className="block text-sm font-semibold">{o.title}</span>
              <span className="block text-sm text-muted-foreground">{o.text}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id} className="text-sm font-medium">{label}</Label>
      {children}
      {(error || hint) && (
        <div id={`${id}-note`} className="space-y-1">
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
      )}
    </div>
  )
}

function Notice({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <p className={cn('flex w-fit items-center gap-2 rounded-2xl border border-primary/40 bg-primary/10 px-3 py-1.5 text-sm', className)}>
      <Info className="h-4 w-4 shrink-0 text-primary" aria-hidden />{children}
    </p>
  )
}

const CREATE_FAILED = 'The room could not be created. Please try again.'
type Room = NonNullable<WizardState['room']>
interface Creation {
  owner: string
  sent: WizardState
  room: Promise<Room>
  /** The latest wizard to wait for it; only that one acts on the reply. */
  follower: object | null
}
/** The room being created. Outside the component, so a host who leaves the page and comes back cannot create a second one. */
let creation: Creation | null = null
/** The wizard on screen, for replies to requests an earlier one sent. */
let live: { owner: string | null; apply: (change: (s: WizardState) => WizardState) => void } | null = null

type DiscordSave = { status: 'idle' | 'saving' | 'saved' } | { status: 'error'; message: string }
const NO_SAVE: DiscordSave = { status: 'idle' }
/** The latest Discord save of each room, by account and draft. Outside the component, so leaving the page loses neither a pending save nor its outcome. */
const discordSaves = new Map<string, DiscordSave>()
const discordListeners = new Set<() => void>()
const discordKey = (userId: string | null, draftId: string) => `${userId}:${draftId}`
const setDiscordSave = (key: string, save: DiscordSave) => {
  discordSaves.set(key, save)
  discordListeners.forEach(changed => changed())
}
const onDiscordSave = (changed: () => void) => {
  discordListeners.add(changed)
  return () => { discordListeners.delete(changed) }
}

async function requestRoom(owner: string, sent: WizardState, budget: number): Promise<Room> {
  const request = wizardRequest(sent, budget)
  const attempt = attemptToken(owner, 'start-league', request)
  const res = await fetch('/api/draft/create', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...request, attempt }),
  })
  const body = await res.json().catch(() => ({})) as { roomCode?: string; draftUuid?: string; error?: string }
  if (!res.ok || !body.roomCode || !body.draftUuid) throw new Error(body.error || CREATE_FAILED)
  attemptDone(owner, 'start-league', attempt)
  return { code: body.roomCode, draftId: body.draftUuid }
}

/** Format, draft, invite. Choices survive a refresh and the sign-in detour; an account is only needed to create the room. */
export function LeagueWizard({ signedIn = null }: { signedIn?: boolean | null }) {
  const { user } = useAuth()
  // A new account starts a new wizard: what the last one typed never stays on screen or gets saved again.
  return <Wizard key={user?.id ?? 'signed-out'} signedIn={signedIn} />
}

/** What the server renders, and what a visitor without a saved setup starts with. */
const FRESH = newWizard()

function Wizard({ signedIn }: { signedIn: boolean | null }) {
  const { user, loading: authLoading } = useAuth()
  const userId = user?.id ?? null
  /** Clerk has not answered for a while; its script may be blocked. */
  const late = useLate(authLoading)
  /** Null until the saved setup is read; nothing is saved or changed before that. */
  const [loaded, setState] = useState<WizardState | null>(null)
  const state = loaded ?? FRESH
  const [pool, setPool] = useState<{ formatId: string; costs: number[] | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** What is typed in the budget field while it is being edited; null shows the budget in use. */
  const [budgetText, setBudgetText] = useState<string | null>(null)
  /** The custom roster field is open; what is typed in it, null once it is left. */
  const [customRoster, setCustomRoster] = useState(false)
  const [rosterText, setRosterText] = useState<string | null>(null)
  const saveKey = state.room ? discordKey(userId, state.room.draftId) : null
  const discord = useSyncExternalStore(onDiscordSave, () => (saveKey && discordSaves.get(saveKey)) || NO_SAVE, () => NO_SAVE)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const me: typeof live = { owner: userId, apply: change => setState(s => s && change(s)) }
    live = me
    return () => { if (live === me) live = null }
  }, [userId])
  // Before paint, so a saved setup never shows the empty form first.
  useLayoutEffect(() => {
    // An account's saved setup waits until we know who is here.
    const unknown = authLoading && !!savedWizardOwner()
    setRestoring(unknown && !late)
    // No answer: an empty form that works. The saved setup stays where it is, unseen, until we know who is here or
    // this visitor changes something.
    if (unknown && late) setState(s => s ?? FRESH)
    else if (!unknown) {
      const saved = readWizard(claimWizard(userId))
      setState(s => s ?? saved)
    }
    return () => setRestoring(false)
  }, [authLoading, late, userId])
  useEffect(() => {
    if (loaded && loaded !== FRESH) saveWizard(loaded, userId)
  }, [loaded, userId])

  const accountName: string | undefined = user?.user_metadata?.display_name
  useEffect(() => {
    if (accountName) setState(s => (s && !s.coachName ? { ...s, coachName: accountName.slice(0, WIZARD_NAME_MAX) } : s))
  }, [accountName, loaded === null]) // eslint-disable-line react-hooks/exhaustive-deps -- fill once per load, not after the coach clears it

  /** A server reply changes the wizard on screen, or its saved copy when the host has left the page. False: another account is here now. */
  const settle = (change: (s: WizardState) => WizardState): boolean => {
    if (live?.owner === userId) live.apply(change)
    else if (savedWizardOwner() === userId) saveWizard(change(readWizard(sessionStorage.getItem(WIZARD_KEY))), userId)
    else return false
    return true
  }
  const focusHeading = () => {
    requestAnimationFrame(() => {
      if (!heading.current) return // the host has left the page
      window.scrollTo({ top: 0 })
      heading.current.focus({ preventScroll: true })
    })
  }

  const saveWebhook = async (draftId: string, webhook: string) => {
    const key = discordKey(userId, draftId)
    if (discordSaves.get(key)?.status === 'saving') return
    setDiscordSave(key, { status: 'saving' })
    const room = (change: (s: WizardState, r: Room) => WizardState) => settle(s => (s.room?.draftId === draftId ? change(s, s.room) : s))
    try {
      const res = await fetch(`/api/draft/${draftId}/discord`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draftWebhook: webhook }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => null) as { error?: string } | null)?.error ?? '')
      room((s, r) => ({ ...s, webhook: '', room: { ...r, discord: true } }))
      setDiscordSave(key, { status: 'saved' })
    } catch (err) {
      // The latest save decides: an earlier success no longer counts, after a refresh either.
      room((s, r) => ({ ...s, room: { code: r.code, draftId: r.draftId } }))
      // A TypeError is the browser's own network text.
      setDiscordSave(key, { status: 'error', message: err instanceof Error && !(err instanceof TypeError) ? err.message : '' })
    }
  }

  const follow = async (c: Creation) => {
    const me = {}
    c.follower = me
    setBusy(true)
    setError(null)
    const result = await c.room.then(room => ({ room }), (err: unknown) => ({ err }))
    if (c.follower !== me) return // a newer wizard has taken over
    if (creation === c) creation = null
    setBusy(false)
    if ('err' in result) return setError(result.err instanceof Error ? result.err.message : CREATE_FAILED)
    const { sent } = c
    const { room } = result
    // The settings that were sent, so the invite always describes this room.
    if (!settle(() => ({ ...sent, room }))) return
    grantDraftAccess(room.code, true)
    focusHeading()
    analytics.draftCreated({ draftId: room.code.toLowerCase(), format: sent.formatId, draftType: sent.draftType, teamCount: sent.teams })
    if (sent.webhook.trim()) void saveWebhook(room.draftId, sent.webhook.trim())
  }
  useEffect(() => {
    if (authLoading || !creation) return
    if (creation.owner !== userId) { creation = null; return }
    setState(creation.sent)
    void follow(creation)
  }, [authLoading, userId]) // eslint-disable-line react-hooks/exhaustive-deps -- pick up a creation once, when we know who is here

  const formatId = state.formatId
  useEffect(() => {
    let live = true
    fetchPokemonForFormat(formatId)
      .then(mons => { if (live) setPool({ formatId, costs: mons.map(m => m.cost) }) })
      .catch(() => { if (live) setPool({ formatId, costs: null }) }) // the server checks the setup again
    return () => { live = false }
  }, [formatId])

  const roster = wizardRoster(state)
  const rosterFits = roster >= WIZARD_ROSTER.min && roster <= WIZARD_ROSTER.max
  const costs = pool?.formatId === formatId ? pool?.costs ?? null : null
  const suggested = useMemo(() => (costs && rosterFits ? suggestedBudget(costs, state.teams, roster) : null), [costs, state, roster, rosterFits])

  const set = (patch: Partial<WizardState>) => { setError(null); setState(s => s && { ...s, ...patch }) }
  const go = (step: WizardStep) => {
    setBudgetText(null)
    setRosterText(null)
    set({ step })
    focusHeading()
  }

  /** The suggested budget is not known yet: a room made now would get a number the host never saw. */
  const pricing = state.budget === null && pool?.formatId !== formatId
  const budget = state.budget ?? suggested ?? 100
  const rosterProblem = rosterFits ? null : `Use ${WIZARD_ROSTER.min} to ${WIZARD_ROSTER.max} Pokémon.`
  const isCustomRoster = customRoster || !WIZARD_ROSTERS.some(n => n === roster)
  /** Snake prices are fixed, so the last coach may find only dearer Pokémon left. An auction has no such floor. */
  const fill = costs && rosterFits && state.draftType === 'points' ? minimumFillBudget(costs, state.teams, roster) : 0
  const budgetLine = [fill > 0 && Number.isFinite(fill) && `Minimum ${fill}`, suggested !== null && `Suggested ${suggested}`, budget !== suggested && `Yours ${budget}`].filter(Boolean).join(' · ')
  const issue = costs && rosterFits
    ? checkDraftFeasibility({ draftType: state.draftType, maxTeams: state.teams, rosterSize: roster, budgetPerTeam: budget, poolCosts: costs }).issues[0]
    : undefined
  const setupProblem = budget > WIZARD_BUDGET.max ? `Use ${WIZARD_BUDGET.min} to ${WIZARD_BUDGET.max} points.`
    : issue?.field === 'pool' ? issue.message
      : budget < fill ? budgetLine
        : budget < WIZARD_BUDGET.min ? `Use ${WIZARD_BUDGET.min} to ${WIZARD_BUDGET.max} points.`
          : issue?.message ?? null
  const webhookProblem = state.webhook.trim() ? (r => (r.ok ? null : r.error))(validateDiscordWebhookUrl(state.webhook)) : null
  const format = getFormatById(state.formatId)

  const create = async () => {
    const problem = [
      validateName(state.coachName, { fieldLabel: 'Your name', maxLength: WIZARD_NAME_MAX }),
      validateName(state.teamName, { fieldLabel: 'Team name', maxLength: WIZARD_NAME_MAX }),
      validateName(state.leagueName, { fieldLabel: 'League name', maxLength: WIZARD_NAME_MAX, allowEmpty: true }),
    ].find(r => !r.ok)
    if (problem && !problem.ok) return setError(problem.reason ?? 'Check the names.')
    const setup = rosterProblem ?? setupProblem
    if (setup) return setError(`${setup.replace(/\.?$/, '.')} Go back to Draft to change it.`)
    if (webhookProblem) return setError(webhookProblem)
    creation = { owner: userId!, sent: state, room: requestRoom(userId!, state, budget), follower: null }
    void follow(creation)
  }

  const back = (step: WizardStep) => (
    <Button type="button" variant="outline" className="min-h-11" onClick={() => go(step)}><ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden />Back</Button>
  )
  const webhookField = (
    <Field id="webhook" label="Discord webhook (optional)" error={webhookProblem} hint="Posts each pick and whose turn it is. In Discord: channel settings, Integrations, Webhooks.">
      <Input id="webhook" type="url" inputMode="url" autoComplete="off" className={FIELD} placeholder="https://discord.com/api/webhooks/…" value={state.webhook}
        disabled={discord.status === 'saving'} aria-invalid={!!webhookProblem} aria-describedby="webhook-note" onChange={e => { if (saveKey) setDiscordSave(saveKey, NO_SAVE); set({ webhook: e.target.value.trim() }) }} />
    </Field>
  )

  return (
    <>
    {!loaded && <div className={cn('page-narrow', SHOW_WHILE_RESTORING)}><LoadingLine text="Loading your setup…" /></div>}
    <div className={cn(HIDE_WHILE_RESTORING, 'page-narrow space-y-4 max-md:pb-[calc(5rem+env(safe-area-inset-bottom))]')}>
      <div>
        <h1 className="page-title">Start a league</h1>
        <p className="text-sm text-muted-foreground">Three steps to an invite link.</p>
        {!state.room && state.step === 1 && !user && !(authLoading && signedIn) && <Notice className="mt-2">Set up now, sign in at the end.</Notice>}
      </div>

      <ol aria-label="Progress" className="flex items-center gap-2">
        {STEPS.map((label, i) => {
          const n = (i + 1) as WizardStep
          const done = state.room !== null || n < state.step
          const current = !state.room && n === state.step
          return (
            <li key={label} aria-current={current ? 'step' : undefined} className={cn('flex min-w-0 items-center gap-2 text-sm', i > 0 && 'flex-1', current ? 'font-semibold' : 'text-muted-foreground')}>
              {i > 0 && <span aria-hidden className={cn('h-0.5 flex-1 rounded-full', done || current ? 'bg-primary' : 'bg-muted')} />}
              <span aria-hidden className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-full border text-xs font-semibold tabular-nums', (done || current) ? 'border-primary bg-primary text-primary-foreground' : 'bg-background')}>
                {done ? <Check className="h-4 w-4" /> : n}
              </span>
              {label}{done && <span className="sr-only"> (done)</span>}
            </li>
          )
        })}
      </ol>

      {state.room ? (
        <HQCard aria-labelledby="wizard-heading" className="space-y-5 p-4 sm:p-6">
          <div>
            <h2 id="wizard-heading" ref={heading} tabIndex={-1} className="section-heading outline-none">Your room is ready</h2>
            <p className="mt-1 text-sm text-muted-foreground">Send this to your {state.teams - 1 === 1 ? 'opponent' : `other ${state.teams - 1} coaches`}. They join with a free account.</p>
          </div>
          <p className="rounded-lg bg-muted p-4 text-center font-mono text-3xl font-bold tracking-[0.2em] slashed-zero" aria-label={`Room code ${state.room.code.split('').join(' ')}`}>{state.room.code}</p>
          <div className="[&_button]:min-h-11 [&_button]:flex-1">
            <InviteShareButton draftId={state.room.draftId} roomCode={state.room.code} formatName={format?.shortName} draftType={state.draftType === 'auction' ? 'auction' : 'snake'} maxTeams={state.teams} seatsFilled={1} />
          </div>
          {discord.status === 'saved' || (discord.status === 'idle' && state.room.discord)
            ? <p role="status" className="text-sm text-green-700 dark:text-green-400">Discord is connected. Picks will post to your channel.</p>
            : (
              <div className="space-y-2">
                {webhookField}
                {discord.status === 'error' && <p role="alert" className="text-sm text-destructive">Discord was not connected. {discord.message} Your room is fine: try again, or add it later in the room&apos;s Discord settings.</p>}
                <Button type="button" variant="outline" className="min-h-11" disabled={discord.status === 'saving' || !!webhookProblem || !state.webhook} onClick={() => void saveWebhook(state.room!.draftId, state.webhook.trim())}>
                  {discord.status === 'saving' ? 'Connecting…' : 'Connect Discord'}
                </Button>
              </div>
            )}
          <div className="flex flex-col gap-2 border-t pt-4 sm:flex-row">
            <Button asChild className="min-h-11 sm:flex-1">
              <Link href={`/draft/${state.room.code.toLowerCase()}?isHost=true`}>Open the draft room</Link>
            </Button>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => { setState({ ...newWizard(), coachName: state.coachName }); focusHeading() }}>Start another league</Button>
          </div>
        </HQCard>
      ) : (
        <HQCard aria-labelledby="wizard-heading" className="p-4 sm:p-6">
          {/* method=dialog: a tap on Next before React has started does nothing instead of reloading the page. */}
          <form
            method="dialog"
            className="space-y-5"
            onSubmit={e => {
              e.preventDefault()
              if (state.step === 1) go(2)
              else if (state.step === 2) { if (!setupProblem && !rosterProblem) go(3) }
              else if (user && !busy && !pricing) void create()
            }}
          >
            <h2 id="wizard-heading" ref={heading} tabIndex={-1} className="section-heading outline-none"><span className="sr-only">Step {state.step} of 3: </span>{HEADINGS[state.step - 1]}</h2>

            {/* Locked while the room is made: what is on screen is what was sent. */}
            <fieldset disabled={busy} className="min-w-0 space-y-5">
              {state.step === 1 && (
                <>
                  <Choices legend="Format" options={WIZARD_FORMATS} value={state.formatId} onChange={id => set({ formatId: id })} />
                  <Choices legend="Where you battle" options={WIZARD_PLATFORMS} value={state.platform} onChange={platform => set({ platform })} className="sm:grid-cols-2" />
                  <div className="flex justify-end"><Button type="submit" className="min-h-11 w-full sm:w-auto sm:px-8">Next: Draft</Button></div>
                </>
              )}

              {state.step === 2 && (
                <>
                  <Choices legend="Draft type" options={WIZARD_DRAFT_TYPES} value={state.draftType} onChange={draftType => set({ draftType, timer: fitTimer(state.timer, draftType) })} className="sm:grid-cols-2" />
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                    <Field id="teams" label="Teams">
                      <select id="teams" className={cn(HQ_SELECT, 'h-11 w-full text-base sm:text-sm md:h-11')} value={state.teams} onChange={e => set({ teams: Number(e.target.value) })}>
                        {Array.from({ length: WIZARD_TEAMS.max - WIZARD_TEAMS.min + 1 }, (_, i) => i + WIZARD_TEAMS.min).map(n => <option key={n} value={n}>{n}</option>)}
                      </select>
                    </Field>
                    <Field id="roster" label="Pokémon per team">
                      <select id="roster" className={cn(HQ_SELECT, 'h-11 w-full text-base sm:text-sm md:h-11')} value={isCustomRoster ? 'custom' : roster} onChange={e => {
                        const custom = e.target.value === 'custom'
                        setCustomRoster(custom)
                        setRosterText(null)
                        if (!custom) set({ roster: Number(e.target.value) })
                      }}>
                        {WIZARD_ROSTERS.map(n => <option key={n} value={n}>{n}</option>)}
                        <option value="custom">Custom</option>
                      </select>
                    </Field>
                    {isCustomRoster && (
                      <Field id="roster-custom" label="Custom size" error={rosterProblem} hint={rosterProblem ? undefined : `${WIZARD_ROSTER.min} to ${WIZARD_ROSTER.max} Pokémon`}>
                        <Input id="roster-custom" type="number" inputMode="numeric" min={WIZARD_ROSTER.min} max={WIZARD_ROSTER.max} className={FIELD} aria-invalid={!!rosterProblem} aria-describedby="roster-custom-note"
                          value={rosterText ?? roster} onBlur={() => setRosterText(null)}
                          onChange={e => {
                            setRosterText(e.target.value)
                            set({ roster: e.target.value === '' ? null : Math.min(99, Math.max(0, Math.trunc(Number(e.target.value)) || 0)) })
                          }} />
                      </Field>
                    )}
                    <Field id="timer" label={state.draftType === 'auction' ? 'Bid timer' : 'Pick timer'} hint={state.draftType === 'auction' ? 'Also how long a coach has to nominate.' : undefined}>
                      <select id="timer" className={cn(HQ_SELECT, 'h-11 w-full text-base sm:text-sm md:h-11')} value={state.timer} aria-describedby={state.draftType === 'auction' ? 'timer-note' : undefined} onChange={e => set({ timer: Number(e.target.value) })}>
                        {wizardTimers(state.draftType).map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                      </select>
                    </Field>
                  </div>
                  <Field id="budget" label="Points per team" error={setupProblem} hint={suggested !== null && setupProblem !== budgetLine ? budgetLine : undefined}>
                    <Input id="budget" type="number" inputMode="numeric" min={WIZARD_BUDGET.min} max={WIZARD_BUDGET.max} className={FIELD} aria-invalid={!!setupProblem} aria-describedby="budget-note"
                      value={budgetText ?? state.budget ?? suggested ?? ''} onBlur={() => setBudgetText(null)}
                      onChange={e => {
                        setBudgetText(e.target.value)
                        set({ budget: e.target.value === '' ? null : Math.min(99999, Math.max(0, Math.trunc(Number(e.target.value)) || 0)) })
                      }} />
                  </Field>
                  <div className="flex justify-between gap-2">{back(1)}<Button type="submit" disabled={!!setupProblem || !!rosterProblem} className="min-h-11 flex-1 sm:flex-none sm:px-8">Next: Invite</Button></div>
                </>
              )}

              {state.step === 3 && (
                <>
                  <p className="text-sm text-muted-foreground">
                    {format?.shortName} · {WIZARD_DRAFT_TYPES.find(d => d.id === state.draftType)!.title} · {state.teams} teams · {roster} Pokémon each · {pricing ? '…' : budget} points · {state.timer ? `${wizardTimers(state.draftType).find(t => t.value === state.timer)?.label} per ${state.draftType === 'auction' ? 'lot' : 'pick'}` : 'no timer'}
                  </p>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field id="coach" label="Your name"><Input id="coach" className={FIELD} maxLength={WIZARD_NAME_MAX} autoComplete="nickname" value={state.coachName} onChange={e => set({ coachName: e.target.value })} /></Field>
                    <Field id="team" label="Your team name"><Input id="team" className={FIELD} maxLength={WIZARD_NAME_MAX} autoComplete="off" value={state.teamName} onChange={e => set({ teamName: e.target.value })} /></Field>
                  </div>
                  <Field id="league" label="League name (optional)"><Input id="league" className={FIELD} maxLength={WIZARD_NAME_MAX} autoComplete="off" value={state.leagueName} onChange={e => set({ leagueName: e.target.value })} /></Field>
                  {webhookField}
                  {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                  {late && <p role="alert" className="text-sm text-destructive">We can&apos;t check your account: the sign-in service does not answer. Your choices are kept in this tab. Check your connection, or allow this site in your blocker, then try again.</p>}
                  <div className="flex justify-between gap-2">
                    {back(2)}
                    {user
                      ? <Button type="submit" disabled={pricing} className="min-h-11 flex-1 sm:flex-none sm:px-8">{busy ? 'Creating…' : pricing ? 'Checking prices…' : 'Get invite link'}</Button>
                      : late
                        ? <Button type="button" className="min-h-11 flex-1 sm:flex-none sm:px-8" onClick={() => window.location.reload()}>Try again</Button>
                      : authLoading
                        ? <Button type="button" disabled className="min-h-11 flex-1 sm:flex-none sm:px-8">Checking your account…</Button>
                        : <Button asChild className="min-h-11 flex-1 sm:flex-none sm:px-8"><Link href="/sign-in?redirect_url=%2Fstart-league">Sign in to get the link</Link></Button>}
                  </div>
                  {!user && !late && !(authLoading && signedIn) && <Notice>A free account owns the room. Your choices are kept while you sign in.</Notice>}
                </>
              )}
            </fieldset>
          </form>
        </HQCard>
      )}
      {!state.room && (
        <p className="text-sm text-muted-foreground">
          Custom prices, tiers or house rules? <Link href="/create-draft" className="font-medium text-primary underline-offset-4 hover:underline">Use the full setup</Link>
        </p>
      )}
    </div>
    </>
  )
}

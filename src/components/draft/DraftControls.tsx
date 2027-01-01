'use client'

import { useState, useCallback, memo } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  Play,
  Pause,
  Square,
  SkipForward,
  ChevronDown,
  ChevronUp,
  Timer,
  Crown,
  Undo,
  Bell,
  RotateCcw,
  Trash2,
  Shuffle,
  Trophy,
  Users,
  UserMinus
} from 'lucide-react'
import { notify } from '@/lib/notifications'
import { cn } from '@/lib/utils'

interface DraftControlsProps {
  draftStatus: 'waiting' | 'drafting' | 'completed' | 'paused'
  currentTurn: number
  totalTeams: number
  currentTeam: string | null
  teams: Array<{
    id: string
    name: string
    userName: string
    draftOrder: number
    picks: string[]
  }>
  isHost: boolean
  isAdmin?: boolean
  isStarting?: boolean
  timeRemaining?: number
  onStartDraft: () => void
  onShuffleDraftOrder?: () => void
  onPauseDraft: () => void | Promise<void>
  onResumeDraft: () => void | Promise<void>
  onEndDraft: () => void | Promise<void>
  onResetDraft?: () => void | Promise<void>
  onDeleteDraft?: () => void
  /** Omit for auction drafts — nomination turns advance server-side only. */
  onAdvanceTurn?: () => void | Promise<void>
  /** Untimed auction with no live lot, host only: nothing else gets past an absent nominator. */
  onSkipNomination?: (turn: number) => void | Promise<void>
  onSetTimer: (seconds: number) => void
  onEnableProxyPicking?: () => void
  onDisableProxyPicking?: () => void
  isProxyPickingEnabled?: boolean
  isShuffling?: boolean
  onUndoLastPick?: () => void | Promise<void>
  onRequestNotificationPermission?: () => void
  onPingCurrentPlayer?: () => void
  onViewResults?: () => void
  onRemoveTeam?: (teamId: string) => void
  canUndo?: boolean
  notificationsEnabled?: boolean
  maxPokemonPerTeam?: number
}

const DraftControls = memo(function DraftControls({
  draftStatus,
  currentTurn,
  totalTeams: _totalTeams,
  currentTeam: _currentTeam,
  teams,
  isHost,
  isAdmin = false,
  isStarting = false,
  timeRemaining = 60,
  onStartDraft,
  onShuffleDraftOrder,
  onPauseDraft,
  onResumeDraft,
  onEndDraft,
  onResetDraft,
  onDeleteDraft,
  onAdvanceTurn,
  onSkipNomination,
  onSetTimer,
  onEnableProxyPicking: _onEnableProxyPicking,
  onDisableProxyPicking: _onDisableProxyPicking,
  isProxyPickingEnabled: _isProxyPickingEnabled = false,
  isShuffling = false,
  onUndoLastPick,
  onRequestNotificationPermission,
  onPingCurrentPlayer,
  onViewResults,
  onRemoveTeam,
  canUndo = false,
  notificationsEnabled = false,
  maxPokemonPerTeam = 6
}: DraftControlsProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const [isPhoneSettingsOpen, setIsPhoneSettingsOpen] = useState(false)
  const [confirmAction, setConfirmAction] = useState<{
    title: string
    description: string
    confirmLabel: string
    variant: 'default' | 'destructive'
    onConfirm: () => void
  } | null>(null)
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('')
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)

  const [isActionPending, setIsActionPending] = useState(false)

  // Await the host action and toast success only once it resolved. The
  // action's own catch already toasted the server error, so a rejection here
  // just suppresses the success toast. Also blocks double clicks in flight.
  const runHostAction = async (action: () => void | Promise<void>, onSuccess: () => void) => {
    if (isActionPending) return
    setIsActionPending(true)
    try {
      await action()
      onSuccess()
    } catch {
      // error toast shown by the action
    } finally {
      setIsActionPending(false)
    }
  }

  const handlePauseDraft = () => runHostAction(onPauseDraft, () =>
    notify.warning('Draft Paused', 'The draft has been paused by the host'))

  const handleResumeDraft = () => runHostAction(onResumeDraft, () =>
    notify.success('Draft Resumed', 'The draft has been resumed'))

  const handleEndDraft = () => {
    const short = teams.filter(t => t.picks.length < maxPokemonPerTeam)
    const names = short.map(t => `${t.name} (${t.picks.length} of ${maxPokemonPerTeam})`).join(', ')

    setConfirmAction({
      title: 'End Draft',
      description: short.length > 0
        ? `Not full yet: ${names}. If you end the draft now, these rosters stay short. This action cannot be undone.`
        : 'Are you sure you want to end this draft? This action cannot be undone.',
      confirmLabel: 'End Draft',
      variant: 'destructive',
      onConfirm: () => {
        void runHostAction(onEndDraft, () =>
          notify.info('Draft Ended', 'The draft has been ended by the host'))
      },
    })
  }

  const handleAdvanceTurn = () => {
    setConfirmAction({
      title: 'Skip Turn',
      description: 'Are you sure you want to skip the current turn?',
      confirmLabel: 'Skip Turn',
      variant: 'default',
      onConfirm: () => {
        if (onAdvanceTurn) {
          void runHostAction(onAdvanceTurn, () =>
            notify.warning('Turn Skipped', 'The current turn has been skipped'))
        }
      },
    })
  }

  const handleSkipNomination = () => {
    // The turn on screen when the question opens; the server refuses it once it has passed.
    const turn = currentTurn
    setConfirmAction({
      title: 'Skip Nomination',
      description: 'Skip this nomination and move on to the next team?',
      confirmLabel: 'Skip Nomination',
      variant: 'default',
      onConfirm: () => {
        if (onSkipNomination) {
          void runHostAction(() => onSkipNomination(turn), () =>
            notify.warning('Nomination Skipped', 'The next team can nominate now'))
        }
      },
    })
  }

  const handleSetTimer = useCallback((value: string) => {
    const seconds = parseInt(value)
    onSetTimer(seconds)
  }, [onSetTimer])

  const handleUndo = () => {
    setConfirmAction({
      title: 'Undo Last Pick',
      description: 'Are you sure you want to undo the last pick?',
      confirmLabel: 'Undo Pick',
      variant: 'default',
      onConfirm: () => {
        if (onUndoLastPick) {
          void runHostAction(onUndoLastPick, () =>
            notify.success('Pick Undone', 'The last pick has been undone'))
        }
      },
    })
  }

  const handleShuffleDraftOrder = () => {
    // useDraftActions toasts the shuffle result itself (success or error).
    onShuffleDraftOrder?.()
  }

  const handleResetDraft = () => {
    setConfirmAction({
      title: 'Reset Draft',
      description: 'Are you sure you want to RESET this draft? This will delete all picks and teams will keep their positions. This action cannot be undone!',
      confirmLabel: 'Reset Draft',
      variant: 'destructive',
      onConfirm: () => {
        if (onResetDraft) {
          void runHostAction(onResetDraft, () =>
            notify.warning('Draft Reset', 'All picks have been cleared.'))
        }
      },
    })
  }

  const handleDeleteDraft = () => {
    setDeleteConfirmInput('')
    setShowDeleteConfirm(true)
  }

  const handleDeleteConfirmed = () => {
    if (deleteConfirmInput === 'DELETE' && onDeleteDraft) {
      setShowDeleteConfirm(false)
      setDeleteConfirmInput('')
      notify.info('Deleting Draft...', 'Notifying all participants and cleaning up data')
      onDeleteDraft()
    }
  }

  if (!isHost && !isAdmin) {
    return null
  }

  const live = draftStatus === 'drafting' || draftStatus === 'paused'
  const settings = (
    <>
      {/* Timer Controls — shown during waiting (pre-config) and drafting */}
      {(draftStatus === 'waiting' || draftStatus === 'drafting') && (
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground flex items-center gap-1">
            <Timer className="h-3 w-3" />
            {draftStatus === 'waiting' ? 'Turn Timer (pre-draft)' : `Turn Timer: ${timeRemaining}s`}
          </label>
          <div className="flex gap-1.5 flex-wrap">
            {[30, 60, 90, 120, 180, 300, 0].map(seconds => (
              <Button
                key={seconds}
                variant={timeRemaining === seconds ? "default" : "outline"}
                size="sm"
                onClick={() => handleSetTimer(String(seconds))}
                className="h-9 text-xs px-3"
              >
                {seconds === 0 ? 'None' : `${seconds}s`}
              </Button>
            ))}
          </div>
        </div>
      )}

      {/* Team Management — waiting state only */}
      {draftStatus === 'waiting' && onRemoveTeam && teams.length > 0 && (
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground flex items-center gap-1">
            <Users className="h-3 w-3" />
            Teams ({teams.length})
          </label>
          <div className="flex flex-col gap-1">
            {teams.map(team => (
              <div key={team.id} className="flex items-center justify-between gap-2 rounded border px-2 py-1.5 text-xs">
                <span className="font-medium">{team.name}</span>
                <span className="text-muted-foreground">{team.userName}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 w-6 p-0 text-destructive hover:bg-destructive/10 hover:text-destructive ml-auto"
                  onClick={() => onRemoveTeam(team.id)}
                  title={`Remove ${team.name}`}
                >
                  <UserMinus className="h-3.5 w-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Notification Permission */}
      {!notificationsEnabled && onRequestNotificationPermission && draftStatus !== 'completed' && (
        <Button
          onClick={onRequestNotificationPermission}
          variant="outline"
          size="sm"
          className="h-9 text-xs"
        >
          <Bell className="h-3.5 w-3.5 mr-1.5" />
          Enable Notifications
        </Button>
      )}

      {/* Danger Zone - Host & Admin */}
      {(isHost || isAdmin) && (
        <div className="pt-2 border-t border-destructive/20 space-y-2">
          <span className="text-xs font-medium text-destructive">Danger Zone</span>
          <div className="flex gap-1.5 flex-wrap">
            {draftStatus !== 'completed' && (
              <Button
                onClick={handleResetDraft}
                variant="outline"
                size="sm"
                className="h-9 text-xs border-destructive/30 text-destructive hover:bg-destructive/10"
                disabled={!onResetDraft}
              >
                <RotateCcw className="h-3.5 w-3.5 mr-1" />
                Reset
              </Button>
            )}
            <Button
              onClick={handleDeleteDraft}
              variant="destructive"
              size="sm"
              className="h-9 text-xs"
              disabled={!onDeleteDraft}
            >
              <Trash2 className="h-3.5 w-3.5 mr-1" />
              Delete
            </Button>
          </div>
        </div>
      )}
    </>
  )

  return (
    <>
      {/* Phones, live room: one button, so the pool stays on the first screen. */}
      {live && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-11 shrink-0 gap-1.5 text-xs md:hidden">
              <Crown className="h-3.5 w-3.5 text-yellow-600" aria-hidden="true" /> {isHost ? 'Host tools' : 'Admin tools'}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60 md:hidden [&_[role=menuitem]]:min-h-11 [&_svg]:mr-2 [&_svg]:h-4 [&_svg]:w-4">
            {draftStatus === 'drafting' ? (
              <>
                {onPingCurrentPlayer && <DropdownMenuItem onSelect={onPingCurrentPlayer}><Bell /> Ping player on the clock</DropdownMenuItem>}
                {canUndo && onUndoLastPick && <DropdownMenuItem onSelect={handleUndo}><Undo /> Undo last pick</DropdownMenuItem>}
                {onAdvanceTurn && <DropdownMenuItem onSelect={handleAdvanceTurn}><SkipForward /> Skip this turn</DropdownMenuItem>}
                {onSkipNomination && <DropdownMenuItem onSelect={handleSkipNomination}><SkipForward /> Skip nomination</DropdownMenuItem>}
                <DropdownMenuItem onSelect={handlePauseDraft} disabled={isActionPending}><Pause /> Pause draft</DropdownMenuItem>
              </>
            ) : (
              <DropdownMenuItem onSelect={handleResumeDraft} disabled={isActionPending}><Play /> Resume draft</DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => setIsPhoneSettingsOpen(true)}><Timer /> Timer and settings</DropdownMenuItem>
            {draftStatus === 'drafting' && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={handleEndDraft} className="text-destructive focus:text-destructive"><Square /> End draft</DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Dialog open={isPhoneSettingsOpen} onOpenChange={setIsPhoneSettingsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Host settings</DialogTitle>
            <DialogDescription>Turn timer, notifications, reset and delete.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">{settings}</div>
        </DialogContent>
      </Dialog>

      {/* Collapsed bar with primary actions */}
      <div className={cn('min-w-0 flex-1 rounded-lg border bg-card shadow-sm', live && 'max-md:hidden')}>
        <div className="flex items-center gap-2 px-3 py-1">
          <Crown className="h-4 w-4 text-yellow-600 flex-shrink-0" />
          <span className="text-sm font-medium text-muted-foreground flex-shrink-0">
            {isHost ? 'Host' : 'Admin'}
          </span>

          {/* Primary actions - scrollable on mobile */}
          <div className="flex items-center gap-1.5 ml-auto overflow-x-auto">
            {draftStatus === 'waiting' && (
              <>
                <Button
                  onClick={handleShuffleDraftOrder}
                  disabled={teams.length < 2 || !onShuffleDraftOrder || isShuffling}
                  variant="outline"
                  size="sm"
                  className="h-9 text-xs flex-shrink-0"
                >
                  <Shuffle className={cn('h-3.5 w-3.5 mr-1', isShuffling && 'animate-spin')} />
                  <span className="hidden sm:inline">Shuffle</span>
                </Button>
                <Button
                  onClick={onStartDraft}
                  disabled={teams.length < 2 || isStarting}
                  size="sm"
                  className="h-9 min-w-24 text-xs bg-green-600 hover:bg-green-700 flex-shrink-0"
                >
                  <Play className={cn('h-3.5 w-3.5 mr-1', isStarting && 'animate-spin')} />
                  {isStarting ? 'Starting...' : `Start (${teams.length})`}
                </Button>
              </>
            )}

            {draftStatus === 'drafting' && (
              <>
                {onPingCurrentPlayer && (
                  <Button onClick={onPingCurrentPlayer} aria-label="Ping" title="Ping the player on the clock" variant="outline" size="sm" className="h-9 w-9 p-0 text-xs flex-shrink-0 lg:w-auto lg:px-3">
                    <Bell className="h-3.5 w-3.5 lg:mr-1" />
                    <span className="hidden lg:inline">Ping</span>
                  </Button>
                )}
                {canUndo && onUndoLastPick && (
                  <Button onClick={handleUndo} aria-label="Undo" title="Undo the last pick" variant="outline" size="sm" className="h-9 w-9 p-0 text-xs flex-shrink-0 lg:w-auto lg:px-3">
                    <Undo className="h-3.5 w-3.5 lg:mr-1" />
                    <span className="hidden lg:inline">Undo</span>
                  </Button>
                )}
                {onAdvanceTurn && (
                  <Button onClick={handleAdvanceTurn} aria-label="Skip" title="Skip this turn" variant="outline" size="sm" className="h-9 w-9 p-0 text-xs flex-shrink-0 lg:w-auto lg:px-3">
                    <SkipForward className="h-3.5 w-3.5 lg:mr-1" />
                    <span className="hidden lg:inline">Skip</span>
                  </Button>
                )}
                {onSkipNomination && (
                  <Button onClick={handleSkipNomination} aria-label="Skip nomination" title="Skip this nomination" variant="outline" size="sm" className="h-9 w-9 p-0 text-xs flex-shrink-0 lg:w-auto lg:px-3">
                    <SkipForward className="h-3.5 w-3.5 lg:mr-1" />
                    <span className="hidden lg:inline">Skip nomination</span>
                  </Button>
                )}
                <Button onClick={handlePauseDraft} disabled={isActionPending} aria-label="Pause draft" variant="outline" size="sm" className="h-9 min-w-24 text-xs flex-shrink-0">
                  <Pause className="h-3.5 w-3.5 mr-1" />
                  Pause
                </Button>
                <Button onClick={handleEndDraft} aria-label="End draft" title="End draft" variant="destructive" size="sm" className="h-9 min-w-24 text-xs flex-shrink-0">
                  <Square className="h-3.5 w-3.5 mr-1" />
                  End
                </Button>
              </>
            )}

            {draftStatus === 'paused' && (
              <Button onClick={handleResumeDraft} disabled={isActionPending} size="sm" className="h-9 min-w-24 text-xs bg-green-600 hover:bg-green-700 flex-shrink-0">
                <Play className="h-3.5 w-3.5 mr-1" />
                Resume
              </Button>
            )}

            {draftStatus === 'completed' && (
              <>
                {onViewResults && (
                  <Button onClick={onViewResults} size="sm" className="h-9 text-xs bg-blue-600 hover:bg-blue-700 flex-shrink-0">
                    <Trophy className="h-3.5 w-3.5 mr-1" />
                    Results
                  </Button>
                )}
                <Button
                  onClick={handleResetDraft}
                  variant="outline"
                  size="sm"
                  className="h-9 text-xs border-destructive/30 text-destructive hover:bg-destructive/10 flex-shrink-0"
                  disabled={!onResetDraft}
                >
                  <RotateCcw className="h-3.5 w-3.5 sm:mr-1" />
                  <span className="hidden sm:inline">Reset</span>
                </Button>
              </>
            )}

            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsExpanded(!isExpanded)}
              aria-label={isExpanded ? 'Hide host settings' : 'Show host settings'}
              aria-expanded={isExpanded}
              className="h-9 w-9 p-0 flex-shrink-0"
            >
              {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </Button>
          </div>
        </div>

        {isExpanded && <div className="space-y-3 border-t px-3 py-3">{settings}</div>}
      </div>

      {/* Confirmation Dialog */}
      <ConfirmDialog
        open={confirmAction !== null}
        onOpenChange={(open) => { if (!open) setConfirmAction(null) }}
        title={confirmAction?.title ?? ''}
        description={confirmAction?.description ?? ''}
        confirmLabel={confirmAction?.confirmLabel}
        variant={confirmAction?.variant}
        onConfirm={() => {
          confirmAction?.onConfirm()
          setConfirmAction(null)
        }}
      />

      {/* Delete Draft Dialog */}
      <AlertDialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Draft Permanently</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3">
                <p>This will remove the draft, kick all participants, and delete all data.</p>
                <p className="font-medium">This action CANNOT be undone!</p>
                <div className="pt-2">
                  <label className="text-sm font-medium">
                    Type &quot;DELETE&quot; to confirm:
                  </label>
                  <input
                    type="text"
                    value={deleteConfirmInput}
                    onChange={(e) => setDeleteConfirmInput(e.target.value)}
                    className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    placeholder="DELETE"
                    autoFocus
                  />
                </div>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setDeleteConfirmInput('')}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteConfirmed}
              disabled={deleteConfirmInput !== 'DELETE'}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90 disabled:opacity-50"
            >
              Delete Draft
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
})

export default DraftControls

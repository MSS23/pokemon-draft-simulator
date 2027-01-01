'use client'

import { useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { LeagueService } from '@/lib/league-service'
import { Loader2 } from 'lucide-react'
import type { ExtendedLeagueSettings } from '@/types'
import { createLogger } from '@/lib/logger'
import { notify } from '@/lib/notifications'
import { friendlyError } from '@/lib/friendly-error'

const log = createLogger('LeagueSettingsModal')

interface LeagueSettingsModalProps {
  isOpen: boolean
  onClose: () => void
  leagueId: string
  currentSettings: ExtendedLeagueSettings
  totalWeeks: number
  onSave: () => void
}

export function LeagueSettingsModal({
  isOpen,
  onClose,
  leagueId,
  currentSettings,
  totalWeeks,
  onSave,
}: LeagueSettingsModalProps) {
  // Only what was changed here is saved: the rest of currentSettings can be older than the league.
  const [changes, setChanges] = useState<Partial<ExtendedLeagueSettings>>({})
  const settings = { ...currentSettings, ...changes }
  const [saving, setSaving] = useState(false)

  const handleSave = async () => {
    try {
      setSaving(true)
      await LeagueService.updateLeagueSettings(leagueId, changes)
      onSave()
    } catch (err) {
      log.error('Failed to save league settings:', err)
      notify.error('Settings not saved', friendlyError(err, 'Something went wrong. Please try again.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>League Settings</DialogTitle>
          <DialogDescription>
            Configure league rules and options. Only the league host can change these.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6 py-4">
          {/* Match platform: chooses the primary report action on match pages. */}
          <div className="space-y-2">
            <Label htmlFor="league-match-platform">Where games are played</Label>
            <Select
              value={settings.matchPlatform ?? 'both'}
              onValueChange={(v) => setChanges(s => ({ ...s, matchPlatform: v as NonNullable<ExtendedLeagueSettings['matchPlatform']> }))}
            >
              <SelectTrigger id="league-match-platform">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="both">Showdown and Switch</SelectItem>
                <SelectItem value="showdown">Showdown (paste replays)</SelectItem>
                <SelectItem value="switch">Switch (YouTube VODs)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="league-result-approval">Match results</Label>
            <Select
              value={settings.requireResultApproval ? 'approve' : 'auto'}
              onValueChange={(v) => setChanges(s => ({ ...s, requireResultApproval: v === 'approve' }))}
            >
              <SelectTrigger id="league-result-approval">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Final when both coaches agree</SelectItem>
                <SelectItem value="approve">Commissioner approves every result</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Results with roster warnings always wait for you.</p>
          </div>

          {/* Match Format */}
          <div className="space-y-2">
            <Label>Match Format</Label>
            <Select
              value={settings.matchFormat}
              onValueChange={(v) => setChanges(s => ({
                ...s,
                matchFormat: v as ExtendedLeagueSettings['matchFormat'],
              }))}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="best_of_1">Best of 1</SelectItem>
                <SelectItem value="best_of_3">Best of 3</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Weekly Trade Deadline */}
          <div className="space-y-2">
            <Label>Weekly Trade Deadline</Label>
            <Select
              value={settings.weeklyTradeDeadline === false ? 'off' : 'on'}
              onValueChange={(v) => setChanges(s => ({
                ...s,
                weeklyTradeDeadline: v === 'on',
              }))}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="on">Enabled (trades lock on Sunday)</SelectItem>
                <SelectItem value="off">Disabled (trade anytime)</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              When enabled, trades are locked on Sunday (match day) each week. Trades reopen on Monday.
            </p>
          </div>

          {/* Season Trade Deadline Week */}
          <div className="space-y-2">
            <Label>Season Trade Deadline</Label>
            <Select
              value={settings.tradeDeadlineWeek ? String(settings.tradeDeadlineWeek) : 'none'}
              onValueChange={(v) => setChanges(s => ({
                ...s,
                tradeDeadlineWeek: v === 'none' ? undefined : Number(v),
              }))}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No season deadline</SelectItem>
                {Array.from({ length: totalWeeks }, (_, i) => (
                  <SelectItem key={i + 1} value={String(i + 1)}>
                    After Week {i + 1}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Hard cutoff after which no trades are allowed for the rest of the season.
            </p>
          </div>

          {/* Admin Override */}
          <div className="space-y-2">
            <Label>Admin Trade Override</Label>
            <Select
              value={settings.adminOverrideTradeDeadline ? 'on' : 'off'}
              onValueChange={(v) => setChanges(s => ({
                ...s,
                adminOverrideTradeDeadline: v === 'on',
              }))}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="off">Disabled (deadlines apply to all)</SelectItem>
                <SelectItem value="on">Enabled (commissioner bypasses deadlines)</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              When enabled, the commissioner can propose and approve trades even after deadlines.
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Saving...
              </>
            ) : (
              'Save Settings'
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

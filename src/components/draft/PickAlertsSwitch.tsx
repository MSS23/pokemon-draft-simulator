import { Bell } from 'lucide-react'
import { Switch } from '@/components/ui/switch'

/** The viewer's on/off switch for the pick alerts in this room (usePickAlertSetting). */
export function PickAlertsSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <section className="space-y-2 rounded-lg border bg-card p-3 text-sm" aria-label="Pick alerts" data-testid="pick-alerts">
      <label className="flex min-h-11 items-center gap-2 font-semibold">
        <Bell className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <span className="flex-1">Pick alerts</span>
        <Switch checked={on} onCheckedChange={onChange} />
      </label>
      <p className="text-xs text-muted-foreground">
        {on ? 'A message, sound and vibration when you are up next and on the clock, while this page is open.' : 'Off. You still see when the server picks for you.'}
      </p>
    </section>
  )
}

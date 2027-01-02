'use client'

import { Button } from '@/components/ui/button'
import { createLogger } from '@/lib/logger'

const log = createLogger('LoadFailed')

/** Shown in place of a part of the page whose code did not arrive; a dialog that is closed shows nothing. */
const LoadFailed = ({ isOpen, open }: { isOpen?: boolean; open?: boolean }) => (isOpen ?? open) === false ? null : (
  <div role="alert" className="flex flex-wrap items-center gap-2 p-4 text-sm">
    <p>This part of the page could not load. Check your connection, then reload the page.</p>
    <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => window.location.reload()}>Reload</Button>
  </div>
)

/** For every `dynamic(() => import(...).then(m => m.Part, loadFailed))`: without it one lost download takes the whole page down. */
export function loadFailed(error: unknown) {
  log.error('A part of the page could not load:', error)
  return LoadFailed as () => React.ReactNode
}

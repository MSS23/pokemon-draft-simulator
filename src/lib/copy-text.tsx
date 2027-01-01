import { toast } from 'sonner'
import { notify } from '@/lib/notifications'

/**
 * Copies text. False when the browser refuses or has no clipboard (http, permissions):
 * the viewer then gets the text itself to copy by hand. `what` completes "Could not copy ...".
 */
export async function copyText(text: string, what: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    if (text.includes('\n')) {
      toast.error(`Could not copy ${what}`, {
        description: <>Copy it by hand:<pre tabIndex={0} className="mt-1 max-h-48 select-all overflow-auto whitespace-pre-wrap break-words text-xs">{text}</pre></>,
        duration: 60000,
        closeButton: true,
      })
    } else {
      notify.error(`Could not copy ${what}`, `Copy it by hand: ${text}`, { duration: 20000 })
    }
    return false
  }
}

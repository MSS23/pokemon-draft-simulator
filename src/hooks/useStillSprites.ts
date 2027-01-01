import { useSyncExternalStore } from 'react'
import { useImagePreference } from '@/contexts/ImagePreferenceContext'

const QUERY = '(prefers-reduced-motion: reduce)'

const subscribe = (onChange: () => void) => {
  const media = window.matchMedia?.(QUERY)
  media?.addEventListener('change', onChange)
  return () => media?.removeEventListener('change', onChange)
}
const wantsStill = () =>
  !!window.matchMedia?.(QUERY)?.matches ||
  !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData

/** True when sprites should be static PNGs: reduced motion, data saver, or the viewer's own GIF / PNG choice. */
export function useStillSprites(): boolean {
  const { imageType } = useImagePreference()
  return useSyncExternalStore(subscribe, wantsStill, () => false) || imageType === 'png'
}

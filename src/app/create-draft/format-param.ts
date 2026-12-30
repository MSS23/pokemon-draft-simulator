import { DEFAULT_FORMAT, isFormatOffered } from '@/lib/formats'

/** ?format=<id> from the /formats/<id> CTAs; unknown and hidden ids fall back to the default. */
export function initialFormatId(param: string | null): string {
  return param && isFormatOffered(param) ? param : DEFAULT_FORMAT
}

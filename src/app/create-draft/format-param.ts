import { DEFAULT_FORMAT, getFormatById } from '@/lib/formats'

/** ?format=<id> from the /formats/<id> CTAs; unknown ids fall back to the default. */
export function initialFormatId(param: string | null): string {
  return param && getFormatById(param) ? param : DEFAULT_FORMAT
}

// Next loads this file on every page before the app, so keep it small: Sentry itself comes later (report-error.ts).
import { reportNavigation, watchErrors } from '@/lib/report-error'

watchErrors()

// App Router navigation spans
export const onRouterTransitionStart = reportNavigation

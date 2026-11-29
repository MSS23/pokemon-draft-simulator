// Never process an unbounded number of drafts in one invocation.
export const MAX_DRAFTS_PER_RUN = 200

// Must match the vercel.json cron (`*/5 * * * *`). The page index advances
// once per scheduled run. Indexing by the wall-clock minute stepped the page
// by 5 between runs, so a page count that shares a factor with 5 (5, 10, …)
// left some drafts off the backstop forever.
export const DRAFT_TICK_CRON_INTERVAL_MS = 5 * 60_000

/** Which 200-draft page this invocation should sweep. `page` is 0-indexed. */
export function selectDraftTickPage(nowMs: number, totalActive: number): {
  page: number
  pageCount: number
  rangeStart: number
} {
  const pageCount = Math.max(1, Math.ceil(totalActive / MAX_DRAFTS_PER_RUN))
  const page = Math.floor(nowMs / DRAFT_TICK_CRON_INTERVAL_MS) % pageCount
  return { page, pageCount, rangeStart: page * MAX_DRAFTS_PER_RUN }
}

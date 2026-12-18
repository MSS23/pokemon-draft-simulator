// A sheet row represents a whole series. A recorded series supersedes it in full.
export function mergeSeriesTotals(settings: unknown, matches: string[], recorded: Set<string>, kills: Map<string, number>, deaths: Map<string, number>) {
  const series = (settings as { seriesTotals?: Record<string, Record<string, number[]>> } | null)?.seriesTotals
  if (!series) return
  for (const id of matches) {
    if (recorded.has(id)) continue
    for (const [pick, pair] of Object.entries(series[id] ?? {})) {
      if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(n => Number.isSafeInteger(n) && n >= 0)) continue
      kills.set(pick, (kills.get(pick) ?? 0) + pair[0])
      deaths.set(pick, (deaths.get(pick) ?? 0) + pair[1])
    }
  }
}

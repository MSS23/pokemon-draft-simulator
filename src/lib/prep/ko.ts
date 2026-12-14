/** KO text for a damage range: "Guaranteed OHKO", "Possible 2HKO" and so on. */
export function koText(min: number, max: number, hp: number): string {
  if (max <= 0 || hp <= 0) return 'No damage'
  const best = Math.ceil(hp / max)
  const label = best === 1 ? 'OHKO' : `${best}HKO`
  return min > 0 && Math.ceil(hp / min) === best ? `Guaranteed ${label}` : `Possible ${label}`
}

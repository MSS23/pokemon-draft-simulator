/** Showdown id: lower case, letters and digits only ("U-turn" -> "uturn", "sand-stream" -> "sandstream"). */
export const toId = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')

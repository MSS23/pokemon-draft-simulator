/** True when the database does not have the function yet (its migration is not applied). */
export const isMissingRpc = (error: { code?: string } | null | undefined): boolean =>
  error?.code === 'PGRST202' || error?.code === '42883'

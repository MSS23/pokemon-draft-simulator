/** Rejects when `work` has not settled after `ms`. The work itself is not cancelled. */
export async function withTimeout<T>(work: PromiseLike<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`No answer after ${ms} ms`)), ms) }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

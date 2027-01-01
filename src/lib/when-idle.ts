/** Runs `job` once the page has loaded and the main thread is free, for code no visitor waits for. Returns a cancel function. */
export function whenIdle(job: () => void): () => void {
  let cancelled = false
  const run = () => { if (!cancelled) job() }
  const loaded = () => {
    // Safari has no requestIdleCallback.
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run, { timeout: 5000 })
    else setTimeout(run, 1000)
  }
  if (document.readyState === 'complete') loaded()
  else window.addEventListener('load', loaded, { once: true })
  return () => {
    cancelled = true
    window.removeEventListener('load', loaded)
  }
}

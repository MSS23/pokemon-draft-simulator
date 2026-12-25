export function matchVideo(value?: string | null): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:') return null
    const id = url.hostname === 'youtu.be' ? url.pathname.slice(1)
      : ['www.youtube.com','youtube.com','m.youtube.com'].includes(url.hostname) && url.pathname === '/watch'
        ? url.searchParams.get('v') : null
    return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? 'https://youtu.be/' + id : null
  } catch { return null }
}

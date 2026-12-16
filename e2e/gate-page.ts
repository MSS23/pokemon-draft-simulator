import type { Page } from '@playwright/test'

/** Only this server and image downloads (Pokemon sprites); nothing else leaves the machine. */
export const blockRemote = (page: Page, baseURL: string | undefined) =>
  page.route(
    (url) => url.origin !== baseURL,
    (route) => {
      const request = route.request()
      return request.resourceType() === 'image' && request.method() === 'GET' ? route.continue() : route.abort()
    }
  )

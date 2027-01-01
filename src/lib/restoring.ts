/**
 * The server cannot see browser storage, so it renders the empty form. On a page load this inline script runs before
 * the first paint: with saved work the form stays hidden and the page's loading line shows (`data-restoring` on <html>)
 * until React has read the save. If React never starts, the form shows after 15 s; the save is only ever read here, and
 * a later start still restores it. A key is a constant or holds a Clerk account id, so nothing a visitor typed reaches the script.
 */
export const restoringScript = (storage: 'localStorage' | 'sessionStorage', key: string) =>
  `try{if(${storage}.getItem(${JSON.stringify(key)})){var r=document.documentElement;r.setAttribute('data-restoring','');window.__restoring=setTimeout(function(){r.removeAttribute('data-restoring')},15000)}}catch{}`

/** React has started, so it decides from here and the script's time limit no longer applies. */
export const setRestoring = (on: boolean) => {
  clearTimeout((window as { __restoring?: number }).__restoring)
  document.documentElement.toggleAttribute('data-restoring', on)
}

export const HIDE_WHILE_RESTORING = '[html[data-restoring]_&]:hidden'
export const SHOW_WHILE_RESTORING = 'hidden [html[data-restoring]_&]:block'

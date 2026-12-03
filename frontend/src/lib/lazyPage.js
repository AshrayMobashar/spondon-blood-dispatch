import { lazy } from 'react'

const RELOAD_FLAG = 'spondon_chunk_reload'

/**
 * `React.lazy` for a route, plus recovery from the one failure lazy loading
 * adds: after a new deploy, a tab opened earlier still asks for the old
 * file names, which no longer exist. The fix is to reload once so the browser
 * fetches the new build. A flag in sessionStorage stops that from looping if
 * the failure is something else (e.g. offline); then the error goes to the
 * page's error boundary as usual.
 */
export function lazyPage(load) {
  return lazy(() =>
    load()
      .then((mod) => {
        try { sessionStorage.removeItem(RELOAD_FLAG) } catch { /* ignore */ }
        return mod
      })
      .catch((err) => {
        let reloaded = false
        try { reloaded = sessionStorage.getItem(RELOAD_FLAG) === '1' } catch { /* ignore */ }
        if (!reloaded) {
          try { sessionStorage.setItem(RELOAD_FLAG, '1') } catch { /* ignore */ }
          window.location.reload()
          return new Promise(() => {})   // hold the spinner until the reload lands
        }
        throw err
      }),
  )
}

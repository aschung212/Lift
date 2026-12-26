import { registerSW } from 'virtual:pwa-register'
import { clearCachedResponses } from '../lib/cachedResponses'
import { isNative } from '../lib/platform'

// The SW must be registered exactly once per document; guarding here keeps the
// composable safe to call from multiple components.
let registered = false

/**
 * Service worker registration for the web (PWA) build.
 *
 * An update never reloads the app (#1562). A new build downloads in the
 * background and waits; the browser switches to it once the app has closed, so
 * the next launch runs it. Until then the old worker keeps serving the old
 * precache, so a screen not opened yet still finds its chunk. Taking over at once
 * meant reloading the page, which discarded a half-typed set and a running rest
 * timer whenever a deploy landed during a workout. `vite.config.js` holds the
 * other half: `registerType: 'prompt'` and `skipWaiting: false`.
 *
 * On the native Capacitor build (#532) the service worker is skipped: WKWebView
 * serves the web assets bundled inside the .ipa, refreshed via `cap sync`, and a
 * stale SW cache could shadow them. The PWA plugin is also disabled at build time
 * for Capacitor builds, so this runtime guard is the second layer.
 */
export function useServiceWorker(): void {
  if (isNative || registered) return
  registered = true

  // Left behind by builds that cached database replies (#1524).
  void clearCachedResponses()

  let registration: ServiceWorkerRegistration | undefined
  // Offline, `update()` rejects. The next check covers it.
  const checkForUpdate = () => { registration?.update().catch(() => {}) }

  registerSW({
    onRegisteredSW(_url, reg) {
      registration = reg ?? undefined
      setInterval(checkForUpdate, 10 * 60 * 1000)
    },
    // Without a callback the plugin reloads the page itself, unguarded (#1511).
    onNeedReload() {},
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkForUpdate()
  })
}

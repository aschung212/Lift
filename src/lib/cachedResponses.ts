import { logError } from './logger'

/** Every API cache an older build's service worker made is named with this prefix. */
export const ACCOUNT_CACHE_PREFIX = 'supabase-'

/**
 * Delete the service worker's cached copies of the account's data (#1525).
 *
 * The current build caches no API response (#1524), but an install keeps what an
 * older one cached, and that worker can still be running until the app closes.
 * So this runs at every launch as well as on sign-out.
 *
 * They live in Cache Storage, which neither the stores' `$reset` nor
 * `localStorage.clear()` nor the IndexedDB wipe touches. The app shell's own
 * caches are left alone, so the next launch still opens offline. Never rejects:
 * a cache that won't delete must not hold up a sign-out.
 */
export async function clearCachedResponses(): Promise<void> {
  if (typeof caches === 'undefined') return
  try {
    const names = await caches.keys()
    await Promise.all(names.filter(name => name.startsWith(ACCOUNT_CACHE_PREFIX)).map(name => caches.delete(name)))
  } catch (e) {
    logError(e, { source: 'clearCachedResponses' })
  }
}

/**
 * Shared persistence plumbing for the Pinia stores (LIFT-819).
 *
 * Every store used to copy-paste the same three-step write dance inside its
 * `_persist()` (localStorage.setItem in a try/catch, IndexedDB backup, cross-tab
 * broadcast) and the same read dance inside its `load()` (getItem + JSON.parse +
 * shape check + corrupt-data fallback). Four copies meant every cross-cutting
 * change — a new storage backend, an encryption layer, quota handling, a schema
 * bump — had to be made and tested four times, and subtle divergences had already
 * crept in.
 *
 * These helpers own ONLY the storage mechanics. Store-specific concerns —
 * payload shape, secondary keys, merge/migration logic, and remote sync — stay
 * in each store.
 */

import { readonly, ref } from 'vue'
import { backupToIDB, ensureLocalStorage } from './durableStorage'
import { broadcastStoreUpdate, type StoreKey } from './crossTabSync'
import { logError, logWarn } from './logger'

/**
 * Payloads localStorage has no room for, by key (#1656). The copy in
 * localStorage is then an older one, so `loadStoreData` reads these first.
 */
const heldPayloads = new Map<string, string>()

const full = ref(false)

/**
 * True while localStorage has no room for the latest changes. They then live in
 * the IndexedDB backup alone, so App.vue asks the user to export a copy.
 */
export const isStorageFull = readonly(full)

function hold(key: string, data: string): void {
  heldPayloads.set(key, data)
  full.value = true
  backupToIDB(key, data, { localWriteFailed: true })
}

/**
 * Write a store's serialized primary payload to localStorage, mirror it to the
 * IndexedDB backup, and notify other tabs.
 *
 * The localStorage write is guarded so a quota/serialization failure is logged
 * (tagged with the store name) rather than thrown into a store mutation; the
 * IndexedDB backup and the cross-tab broadcast still fire so a transient
 * localStorage failure doesn't also silence the durable backup or other tabs.
 * The backup is then marked as the newer copy, so the next launch restores it
 * rather than overwriting it with the stale localStorage one (#1656).
 *
 * Secondary localStorage keys (e.g. the workout store's tag keys, the
 * preferences store's FOUC keys) remain the store's responsibility — only the
 * primary payload is mirrored to the backup.
 */
export function persistStoreData(store: StoreKey, key: string, data: string): void {
  try {
    localStorage.setItem(key, data)
    heldPayloads.delete(key)
    full.value = heldPayloads.size > 0
    backupToIDB(key, data)
  } catch (e) {
    logError(e, { source: `${store}._persist`, size: data.length })
    hold(key, data)
  }
  broadcastStoreUpdate(store)
}

/**
 * At launch, recover a store's payload from the IndexedDB backup when the
 * backup is the current copy.
 *
 * - `restored`: localStorage has it again.
 * - `held`: localStorage has no room, so it is held in memory.
 *
 * Either way the store hydrated from the older copy and must be reloaded.
 */
export async function recoverStoreData(key: string): Promise<'unchanged' | 'restored' | 'held'> {
  const result = await ensureLocalStorage(key)
  if (result.status !== 'no-room') return result.status
  // The backup again too: a write refused while it was being read came from the
  // older copy and will have replaced it.
  hold(key, result.value)
  return 'held'
}

/**
 * Read and JSON.parse a store's primary payload from localStorage, or the newer
 * copy held in memory when localStorage had no room for it.
 *
 * Returns `fallback()` (invoked fresh so the caller can safely mutate the
 * result) when the key is absent, unparseable, or rejected by `validate`.
 * Unlike the lower-level `loadJSON`, a corrupt payload is surfaced via
 * `logWarn` (tagged with the store name) so silent local-state resets are
 * observable instead of vanishing.
 */
export function loadStoreData<T>(
  store: StoreKey,
  key: string,
  fallback: () => T,
  validate?: (parsed: unknown) => boolean,
): T {
  try {
    const raw = heldPayloads.get(key) ?? localStorage.getItem(key)
    if (raw === null) return fallback()
    const parsed: unknown = JSON.parse(raw)
    if (validate && !validate(parsed)) {
      logWarn(`Corrupt ${store} data in localStorage, using fallback`, { reason: 'failed validation' })
      return fallback()
    }
    return parsed as T
  } catch (e) {
    logWarn(`Corrupt ${store} data in localStorage, using fallback`, { error: String(e) })
    return fallback()
  }
}

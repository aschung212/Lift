/**
 * The one description of "is my data getting to the server?" (LIFT-1323).
 *
 * The sync indicator used to be an icon-only `<span>` whose only explanation
 * lived in a `:title` tooltip — hover-only, on an app that ships to iOS and
 * bans hover-gated affordances. There was no tap target, no plain-language
 * account of what had gone wrong, and no way at all to ask the app to try
 * again: read recovery fired only on `online` / foreground-resume / a healed
 * session, so a foreground 500 or an RLS regression simply persisted until the
 * user happened to background the app.
 *
 * This composable is the single source the indicator AND the sheet behind it
 * read, so the button and the explanation can never disagree. It folds three
 * signals into one status — the write queue (`syncStatus`), the four stores'
 * read errors, and the count of writes that gave up (LIFT-1323's
 * `strandedWrites`) — and exposes the one action the user has: `syncNow()`.
 *
 * State lives in a DETACHED effect scope created on first use, not in the
 * calling component's scope: App.vue and the sheet both call this, and the
 * `lastSyncedAt` stamp has to survive the sheet unmounting. Pinia must be
 * active at that first call, which it is — App.vue's setup reaches it first.
 */
import { computed, effectScope, onScopeDispose, ref, watch, type ComputedRef, type Ref } from 'vue'
import { syncStatus } from '../lib/syncQueue'
import { broadcastSyncStatus } from '../lib/crossTabSync'
import { syncQueueStats, formatSyncAge } from '../lib/syncActivity'
import { combineSyncStatus, type SyncErrorKind, type SyncStatus } from '../lib/syncStatus'
import { authNeedsReauth, sessionAwaitingRefresh } from '../lib/sessionHealth'
import { refetchAllStores } from './useSyncRecovery'
import { useWorkoutStore } from '../stores/workout'
import { useBodyweightStore } from '../stores/bodyweight'
import { usePreferencesStore } from '../stores/preferences'
import { useProgressionStore } from '../stores/progression'

/** Outcome of a user-initiated "Try again". */
export type ManualSyncResult = 'synced' | 'offline' | 'failed'

/**
 * How long a session restored from storage may await its refresh before the
 * indicator reports it as offline (#1580). Every signed-in cold start on a
 * device that holds the lifter's data passes through that state for as long
 * as the token refresh takes, a few hundred milliseconds on a working
 * connection, so reporting it at once would flash "Offline" on every launch.
 * Matches useAuth's STORED_SESSION_GRACE_MS: long enough for a refresh on a
 * slow but working connection.
 */
export const AWAITING_REFRESH_INDICATOR_DELAY_MS = 2000

export interface UseSyncStatusReturn {
  /** The folded status the indicator renders. */
  status: ComputedRef<SyncStatus>
  /** Short status line — the indicator's accessible name and the live-region text. */
  label: ComputedRef<string>
  /** Plain-language headline for the sheet. */
  headline: ComputedRef<string>
  /** Plain-language explanation for the sheet, including what is NOT at risk. */
  detail: ComputedRef<string>
  /** Changes written locally that the server has not confirmed. */
  unsentChanges: ComputedRef<number>
  /** Of those, the ones nothing is currently retrying. */
  strandedChanges: ComputedRef<number>
  /** When every signal last agreed, or null if that has not happened yet. */
  lastSyncedAt: Readonly<Ref<number | null>>
  /** "3 minutes ago", or null when there is nothing to describe. */
  lastSyncedLabel: ComputedRef<string | null>
  /** True while `syncNow()` is in flight. */
  isRetrying: Readonly<Ref<boolean>>
  /** Outcome of the most recent `syncNow()`, cleared when the sheet reopens. */
  lastRetryResult: Readonly<Ref<ManualSyncResult | null>>
  /** Replay the journal, flush the queue, re-read every store. */
  syncNow: () => Promise<ManualSyncResult>
  /** Re-read the clock the age label is measured against (call when opening). */
  refreshAge: () => void
  /** Forget the last "Try again" outcome (call when opening). */
  clearRetryResult: () => void
}

/**
 * `navigator.onLine === false` is decisive in one direction only — see the
 * matching note in syncQueue. `true` on a dead uplink is common, so a manual
 * retry always gets attempted when the browser claims connectivity; only an
 * explicit "no interface" answer short-circuits it.
 */
function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

function create(): UseSyncStatusReturn {
  const workout = useWorkoutStore()
  const bodyweight = useBodyweightStore()
  const preferences = usePreferencesStore()
  const progression = useProgressionStore()

  // First non-null wins; only present/absent is used.
  const readError = computed<SyncErrorKind | null>(() =>
    workout.lastSyncError
    ?? bodyweight.lastSyncError
    ?? progression.lastSyncError
    ?? preferences.lastSyncError
    ?? null,
  )

  const strandedChanges = computed(() => syncQueueStats.value.stranded)
  // `pending` and `stranded` are disjoint by construction — `stranded` counts
  // only journal keys with no live attempt behind them — so this sums each
  // unsent change exactly once.
  const unsentChanges = computed(() => syncQueueStats.value.pending + syncQueueStats.value.stranded)

  // A session restored from storage that auth has not refreshed yet (LIFT-1545)
  // binds no store, so the queue, the reads and the journal are all quiet and
  // would fold to "synced" while nothing reaches the account at all. On a
  // dead uplink `navigator.onLine` doesn't say so either, so this does.
  //
  // Not at once, though (#1580): a cold start on a device holding the lifter's
  // data shows the app from the stored session before the refresh has gone
  // out, so this state now lasts the length of a refresh on every such launch,
  // and an indicator that lit (and announced itself to the live region) for
  // those few hundred milliseconds would be noise. It is reported once it has
  // outlasted what a refresh should take. A browser that knows it is offline
  // still reads offline at once, through `syncStatus`.
  const refreshOverdue = ref(false)
  let overdueTimer: ReturnType<typeof setTimeout> | null = null
  const cancelOverdueTimer = (): void => {
    if (overdueTimer !== null) clearTimeout(overdueTimer)
    overdueTimer = null
  }
  watch(sessionAwaitingRefresh, (awaiting) => {
    cancelOverdueTimer()
    if (!awaiting) {
      refreshOverdue.value = false
      return
    }
    overdueTimer = setTimeout(() => {
      overdueTimer = null
      refreshOverdue.value = true
    }, AWAITING_REFRESH_INDICATOR_DELAY_MS)
  }, { immediate: true })
  onScopeDispose(cancelOverdueTimer)

  const status = computed<SyncStatus>(() =>
    refreshOverdue.value
      ? 'offline'
      : combineSyncStatus(syncStatus.value, readError.value, strandedChanges.value),
  )

  const label = computed(() => {
    if (status.value === 'syncing') return 'Syncing...'
    if (status.value === 'error') return 'Sync failed — changes saved locally'
    if (status.value === 'offline') return 'Offline — changes saved locally'
    return ''
  })

  // "Sign-in expired" reads the same decision as App.vue's banner: auth-js
  // refused the refresh (LIFT-1549). A read that came back 401 is not that. Its
  // refresh usually heals it, and one the network blocked keeps the session.
  // The only way to "sign in again" is Sign Out, which clears every change not
  // yet synced, so this must not ask for it while the network is the problem.
  const isAuthFailure = computed(() => status.value === 'error' && authNeedsReauth.value)

  const headline = computed(() => {
    if (status.value === 'syncing') return 'Syncing'
    if (status.value === 'offline') return 'Offline'
    if (isAuthFailure.value) return 'Sign-in expired'
    if (status.value === 'error') return "Couldn't sync"
    return 'Everything is synced'
  })

  const detail = computed(() => {
    if (status.value === 'syncing') return 'Sending your latest changes to your account.'
    if (status.value === 'offline') {
      return 'Your workouts are saved on this device. They will sync automatically when you are back online.'
    }
    if (isAuthFailure.value) {
      return 'Your session expired, so Logbook cannot reach your account. Sign in again to resume syncing — nothing on this device is lost.'
    }
    if (status.value === 'error') {
      return 'Your workouts are saved on this device and nothing has been lost. Logbook keeps retrying in the background.'
    }
    return 'Your workouts are backed up to your account.'
  })

  // The last moment the write queue, all four store reads, and the journal
  // agreed. Stamped from the folded status rather than from each sync call
  // site, so it cannot drift away from what the indicator shows — and it
  // freezes the instant anything breaks, which is what makes "last synced 3
  // hours ago" answer the question the sheet exists for.
  const lastSyncedAt = ref<number | null>(null)
  watch(status, (s) => {
    if (s === 'synced') lastSyncedAt.value = Date.now()
  }, { immediate: true })

  // The clock the age is measured against. Refreshed when the sheet opens and
  // after a retry rather than ticking: a live timer on a rarely-open sheet is
  // a wake-up the battery does not owe us, and the value is coarse anyway.
  const measuredAt = ref(Date.now())
  const lastSyncedLabel = computed(() => {
    const at = lastSyncedAt.value
    if (at === null) return null
    return formatSyncAge(measuredAt.value - at)
  })

  const isRetrying = ref(false)
  const lastRetryResult = ref<ManualSyncResult | null>(null)

  function refreshAge(): void {
    measuredAt.value = Date.now()
  }

  function clearRetryResult(): void {
    // A retry still running when the sheet reopens will report its own outcome.
    lastRetryResult.value = null
  }

  /**
   * Retire a stale label on the shared write-queue status ref.
   *
   * `reportFetchError` writes a READ failure straight into `syncStatus`
   * (LIFT-786, predating the `lastSyncError` fold in LIFT-1179), and the only
   * thing that ever clears it is a successful FLUSH — which returns early on an
   * empty queue. So a read that failed and then recovered leaves the indicator
   * lit for a user who is only browsing history, with nothing able to reset it.
   * A parked-offline flush leaves 'offline' behind the same way.
   *
   * The manual pass just re-read all four stores and drained the queue, so at
   * this point BOTH halves have been verified — clearing here is a conclusion
   * drawn from evidence, not optimism, and without it "Try again" would report
   * a failure that no longer exists. Deliberately scoped to the user-initiated
   * path: the ambient recovery triggers have the same gap, which is a
   * pre-existing defect tracked on its own rather than widened here.
   */
  function clearStaleWriteStatus(): void {
    const stale = syncStatus.value === 'error' || syncStatus.value === 'offline'
    if (!stale || readError.value !== null || unsentChanges.value !== 0) return
    syncStatus.value = 'synced'
    broadcastSyncStatus('synced')
  }

  async function syncNow(): Promise<ManualSyncResult> {
    if (isRetrying.value) return 'failed'
    isRetrying.value = true
    lastRetryResult.value = null
    try {
      if (isOffline()) return (lastRetryResult.value = 'offline')
      // Replays the journal (including keys the server refused — a manual tap
      // is not the ambient signal that bar exists for), flushes the queue, then
      // re-reads all four stores. Writes before reads: every store read is
      // remote-wins, so reading first would repaint the stale server value over
      // the edit that is still queued.
      await refetchAllStores('manual')
      clearStaleWriteStatus()
      const outcome: ManualSyncResult =
        status.value === 'synced' ? 'synced'
          : status.value === 'offline' ? 'offline'
            : 'failed'
      return (lastRetryResult.value = outcome)
    } finally {
      isRetrying.value = false
      refreshAge()
    }
  }

  return {
    status,
    label,
    headline,
    detail,
    unsentChanges,
    strandedChanges,
    lastSyncedAt,
    lastSyncedLabel,
    isRetrying,
    lastRetryResult,
    syncNow,
    refreshAge,
    clearRetryResult,
  }
}

let _scope: ReturnType<typeof effectScope> | null = null
let _api: UseSyncStatusReturn | null = null

export function useSyncStatus(): UseSyncStatusReturn {
  if (!_api) {
    _scope = effectScope(true)
    _api = _scope.run(create) as UseSyncStatusReturn
  }
  return _api
}

/**
 * Drop the singleton and its watcher. TESTS ONLY — App.vue destructures refs
 * off the instance at setup, so stopping the scope under a running app would
 * freeze the indicator until the next full reload. Sign-out needs no reset
 * here: `syncQueue.clear()` zeroes the counts and every store's `$reset` clears
 * `lastSyncError`, which is itself a transition back through 'synced' and
 * re-stamps `lastSyncedAt`.
 */
export function _resetSyncStatus(): void {
  _scope?.stop()
  _scope = null
  _api = null
}

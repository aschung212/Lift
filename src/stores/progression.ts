import { defineStore } from 'pinia'
import { supabase } from '../lib/supabase'
import { syncQueue } from '../lib/syncQueue'
import type { Tables, Json } from '../lib/database.types'
import {
  DEFAULT_WEEKLY_TARGET,
  sanitizeWeeklyTarget,
  sanitizePendingTargetChange,
  type StreakHistoryEntry,
} from '../lib/weeklyTarget'
import { isPlainObject } from '../lib/storage'
import { persistStoreData, loadStoreData } from '../lib/storePersistence'
import { reportFetchError } from '../lib/fetchErrorClassifier'
import { isAuthError, ensureFreshSession } from '../lib/sessionHealth'
import { setDayKey } from '../lib/dates'
import { classifySyncError, type SyncErrorKind } from '../lib/syncStatus'
import { bindAccountRow, holdAccountRow, hasReadAccountRow, markAccountRowRead, forgetAccountRow } from '../lib/accountRowRead'
import { streakHistoryToJson, parseStreakHistory } from '../lib/jsonColumns'

const STORAGE_KEY = 'user-progression'

// --- Types ---

/** The weekly training goal and the streak it has built. */
export interface ProgressionState {
  streakWeeks: number
  weeklyTarget: number                // 1-7, user-set (range owned by sanitizeWeeklyTarget)
  pendingTargetChange: number | null  // staged change, takes effect next Monday
  streakHistory: StreakHistoryEntry[] // append-only
}

// --- Helpers ---

function defaultState(): ProgressionState {
  return {
    streakWeeks: 0,
    weeklyTarget: DEFAULT_WEEKLY_TARGET,
    pendingTargetChange: null,
    streakHistory: [],
  }
}

/**
 * The most recently evaluated entry in a streak history.
 *
 * `evaluatePendingWeeks` appends in ascending week order, but the history also
 * round-trips through a user-writable JSONB blob, so the latest week is found by
 * scanning rather than assuming `at(-1)`. Week starts are `YYYY-MM-DD`, so a
 * lexicographic compare IS a chronological one.
 */
export function latestStreakEntry(history: StreakHistoryEntry[]): StreakHistoryEntry | null {
  let latest: StreakHistoryEntry | null = null
  for (const entry of history) {
    if (!latest || entry.weekStart > latest.weekStart) latest = entry
  }
  return latest
}

/**
 * Merge two streak histories: the one evaluated furthest into the calendar wins
 * (#1269).
 *
 * `streakHistory` is append-only and strictly ordered by week, so unlike the
 * other synced collections it has a well-defined "further along" — the copy
 * whose latest week is later strictly dominates. It must NOT be taken
 * remote-wins like a plain scalar: App.vue's startup catch-up advances the
 * LOCAL history before `_fetchFromSupabase` resolves, so adopting the remote
 * copy unconditionally threw that evaluation away, and the `_syncToSupabase`
 * at the end of the fetch then pushed the reverted value back to the server —
 * replacing the catch-up's own queued payload, since both share the
 * `progression-sync` queue key — which re-armed the identical revert on every
 * launch.
 *
 * Ties break toward the longer history, then toward remote so a genuine
 * multi-device disagreement about the same week keeps the store's remote-wins
 * default.
 */
export function mergeStreakHistory(local: StreakHistoryEntry[], remote: StreakHistoryEntry[]): StreakHistoryEntry[] {
  const localWeek = latestStreakEntry(local)?.weekStart ?? ''
  const remoteWeek = latestStreakEntry(remote)?.weekStart ?? ''
  if (localWeek > remoteWeek) return local
  if (remoteWeek > localWeek) return remote
  return local.length > remote.length ? local : remote
}

function load(): ProgressionState {
  // The shared helper owns the read/parse/corrupt-fallback plumbing.
  const stored = loadStoreData<Record<string, unknown>>(
    'progression',
    STORAGE_KEY,
    () => ({}),
    isPlainObject,
  )
  // Named field by field, so whatever else an older version left in the blob
  // (XP, theme unlocks) is dropped rather than carried along.
  const { streakWeeks } = stored
  return {
    streakWeeks: typeof streakWeeks === 'number' && Number.isFinite(streakWeeks) ? streakWeeks : 0,
    // The streak threshold and its staged change are range-checked here as well
    // as in the setter (LIFT-1505): a value that never came from the setter
    // would freeze every streak (too high) or count untrained weeks (zero).
    weeklyTarget: sanitizeWeeklyTarget(stored.weeklyTarget),
    pendingTargetChange: sanitizePendingTargetChange(stored.pendingTargetChange),
    streakHistory: parseStreakHistory(stored.streakHistory as Json, []),
  }
}

// --- Store ---

/** Tab-local fields: never persisted, never synced, reset by the sign-out wipe. */
interface ProgressionSessionState {
  _userId: string | null
  /**
   * Has this device read `_userId`'s row (LIFT-1515)? There is one row per
   * account, so until it has, a push would replace the account's weekly target
   * and streak history with this device's copy — `_syncToSupabase` holds it
   * instead.
   */
  _accountRowRead: boolean
  // Uniform sync-status contract (LIFT-820): observable by the UI.
  syncing: boolean
  lastSyncError: SyncErrorKind | null
}

function initialSessionState(): ProgressionSessionState {
  return { _userId: null, _accountRowRead: false, syncing: false, lastSyncError: null }
}

export const useProgressionStore = defineStore('progression', {
  state: (): ProgressionState & ProgressionSessionState => ({
    ...load(),
    ...initialSessionState(),
  }),

  actions: {
    _persist() {
      // Strip the tab-local fields — `_userId` and the account-row hold are
      // per-tab, and the sync-status fields (LIFT-820) must never be persisted
      // or synced.
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { _userId: _omit, _accountRowRead: _r, syncing: _s, lastSyncError: _e, ...state } = this.$state
      persistStoreData('progression', STORAGE_KEY, JSON.stringify(state))
    },

    /** Re-read state from localStorage (called by cross-tab sync listener). */
    _reloadFromStorage() {
      const fresh = load()
      // Preserve _userId — it's tab-local, not persisted
      this.$patch({ ...fresh })
      // Another tab may have read the account's row and merged it into the
      // state just reloaded (LIFT-1515) — this tab's copy is the account's now.
      if (!this._accountRowRead && this._userId && hasReadAccountRow('progression', this._userId)) {
        this._accountRowRead = true
      }
    },

    /**
     * Sign-out wipe (called by useAuth.resetStores). Pinia's built-in
     * options-store $reset re-runs the state() factory — whose `...load()`
     * would re-hydrate the signed-out user's goal and streak straight back
     * out of localStorage. A fresh account's first fetch then hits PGRST116
     * (no row) and _syncToSupabase pushes whatever is in memory into the NEW
     * user's row — so the wipe must land both in memory and in the persisted
     * payload.
     *
     * It also forgets which account this device's copy was read from, first
     * (LIFT-1515), so the next sign-in reads before it may push.
     */
    $reset() {
      forgetAccountRow('progression')
      this.$patch(($state) => {
        Object.assign($state, defaultState(), initialSessionState())
      })
      this._persist()
    },

    /**
     * Attach the store to a signed-in account without touching the network:
     * everything `init()` does before its read. Split out so sign-in can bind
     * every store before the splash comes down and run the reads behind it
     * (LIFT-1516).
     */
    bindUser(userId: string) {
      this._userId = userId
      // A device that has read this account's row before pushes exactly as it
      // always has; one that never has holds until `_fetchFromSupabase` lands
      // (LIFT-1515). No base is kept: the read merges the streak history, and
      // the account's own weekly target wins.
      this._accountRowRead = bindAccountRow('progression', userId).read
    },

    /** The session ended but the data stays here (#1557): stop pushing. */
    unbindUser() {
      this._userId = null
    },

    async init(userId: string) {
      this.bindUser(userId)
      await this._fetchFromSupabase()
    },

    /** This device's first read of the account's row: from here on every write is pushed. */
    _markAccountRowRead(userId: string) {
      if (this._accountRowRead) return
      this._accountRowRead = true
      markAccountRowRead('progression', userId)
    },

    /**
     * Hold pushes for `userId` until the next successful read (LIFT-1545). For
     * a session restored from this device that auth could not refresh yet:
     * nothing is bound to it, so changes made meanwhile are not queued. Held, the
     * read that follows the refresh merges them into the account's row and only
     * then pushes, rather than pushing a copy that has not seen the account's.
     */
    holdUntilRead(userId: string) {
      holdAccountRow('progression', userId)
      this._accountRowRead = false
    },

    async _fetchFromSupabase() {
      if (!supabase || !this._userId) return
      const userId = this._userId

      this.syncing = true
      let data: Tables<'user_progression'> | null
      try {
        // A network-layer failure rejects rather than resolving `{ error }`, so
        // the awaited call must be guarded — an unguarded throw here would
        // propagate through init() and reject the whole Promise.allSettled in
        // initStores, leaving the app half-hydrated (LIFT-820).
        const result = await supabase
          .from('user_progression')
          .select('*')
          .eq('user_id', userId)
          .single()
        // Signed out (or switched account) mid-read: the answer belongs to a
        // session that no longer exists. Merging it would hand the signed-out
        // user's streak back to the wiped store, and recording it as read would let
        // the next sign-in push unread defaults (LIFT-1515).
        if (this._userId !== userId) return
        const error = result.error
        if (error) {
          if (error.code === 'PGRST116') {
            // Row genuinely doesn't exist — push local state to create it.
            // This is not a sync failure; clear any prior error. It IS a
            // successful read (LIFT-1515): there is no account row for the
            // push to overwrite.
            this.lastSyncError = null
            this._markAccountRowRead(userId)
            this._syncToSupabase()
          } else {
            // Network/auth/RLS error — route through reportFetchError so an
            // RLS/auth regression is observable instead of silently swallowed
            // (LIFT-786), and record the per-store sync indicator (LIFT-820).
            reportFetchError('progression', error)
            this.lastSyncError = classifySyncError(error)
            // A 401 means an expired token, not offline — refresh once so the
            // next fetch recovers rather than staying local-only (LIFT-784).
            if (isAuthError(error)) void ensureFreshSession()
          }
          return
        }
        data = result.data
      } catch (err) {
        reportFetchError('progression', err)
        this.lastSyncError = classifySyncError(err)
        if (isAuthError(err)) void ensureFreshSession()
        return
      } finally {
        this.syncing = false
      }

      if (!data) return
      this.lastSyncError = null

      // Merge remote state — remote wins for simple scalar fields.
      // `weekly_target` / `pending_target_change` are plain integer columns with
      // no CHECK constraint, so the server stores and returns whatever any
      // client ever sent; re-narrow on the way in (LIFT-1505).
      this.weeklyTarget = sanitizeWeeklyTarget(data.weekly_target ?? this.weeklyTarget)
      // Null is a value here, "nothing is staged". Falling back to the local
      // one brought back a change another device had cancelled (#1507).
      this.pendingTargetChange = sanitizePendingTargetChange(data.pending_target_change)

      // Streak state is DERIVED from the append-only history, not a remote-wins
      // scalar (#1269). `evaluateWeek` stamps the post-update count onto every
      // entry, so the latest entry IS the current streak — taking
      // `data.streak_weeks` on its own could contradict the history we just
      // merged. Only fall back to the remote scalar when neither side has any
      // history to derive from (a legacy row, or a device that has never run a
      // catch-up).
      this.streakHistory = mergeStreakHistory(this.streakHistory, parseStreakHistory(data.streak_history, []))
      this.streakWeeks = latestStreakEntry(this.streakHistory)?.streakCount
        ?? data.streak_weeks
        ?? this.streakWeeks

      // The account's row is merged in, so this device's copy now carries it:
      // from here on every write is pushed, starting with the merge (LIFT-1515).
      this._markAccountRowRead(userId)
      this._persist()
      this._syncToSupabase()
    },

    _syncToSupabase() {
      if (!supabase || !this._userId) return
      // Held until this device has read the account's row (LIFT-1515): before
      // that read, this upsert would overwrite the account's goal and streak
      // with this device's copy — defaults on a fresh install or after the
      // sign-out wipe. The read merges the streak history and then pushes.
      if (!this._accountRowRead) return
      const userId = this._userId
      // The table still has the columns of the retired XP system (total_xp,
      // xp_per_set, unlocked_themes, …). They are deliberately not sent: an
      // upsert leaves an unnamed column alone, so what is stored there stays.
      const payload = {
        user_id: userId,
        streak_weeks: this.streakWeeks,
        weekly_target: this.weeklyTarget,
        pending_target_change: this.pendingTargetChange,
        streak_history: streakHistoryToJson(this.streakHistory),
      }
      // Journaled to IndexedDB alongside the closure (LIFT-1239), so a write
      // made just before the tab closes is replayed on the next launch. The
      // replayed key matches this one, so the _syncToSupabase that follows
      // init()'s merge supersedes any stale replay.
      syncQueue.enqueue(
        'progression-sync',
        () => supabase!.from('user_progression').upsert(payload),
        { op: 'upsert', table: 'user_progression', row: payload },
      )
    },

    // --- Streak & Target Actions ---

    /**
     * Set the goal outright, effective this week. Onboarding only: there is no
     * week in progress to protect yet, where `setWeeklyTarget` stages a change
     * so a goal can't be lowered mid-week to rescue a streak.
     */
    setInitialWeeklyTarget(days: number) {
      this.weeklyTarget = sanitizeWeeklyTarget(days)
      this.pendingTargetChange = null
      this._persist()
      this._syncToSupabase()
    },

    setWeeklyTarget(days: number) {
      // Delegates rather than hand-rolling the clamp, so the range has one
      // definition shared with both hydration paths (LIFT-1505).
      const clamped = sanitizeWeeklyTarget(days)

      // If setting back to the current active target, clear the pending change
      if (clamped === this.weeklyTarget) {
        if (this.pendingTargetChange !== null) {
          this.pendingTargetChange = null
          this._persist()
          this._syncToSupabase()
        }
        return
      }

      // Stage the change — takes effect next Monday
      this.pendingTargetChange = clamped
      this._persist()
      this._syncToSupabase()
    },

    /**
     * Evaluate the completed week. Called at week boundary (Monday).
     * @param daysTrainedThisWeek - number of unique training days in the completed week
     * @param weekStart - ISO date string of the Monday being evaluated
     */
    evaluateWeek(daysTrainedThisWeek: number, weekStart: string) {
      // Determine the effective target for this week
      // Anti-gaming: if there's a pending change, evaluate against the HIGHER target
      const effectiveTarget = this.pendingTargetChange !== null
        ? Math.max(this.weeklyTarget, this.pendingTargetChange)
        : this.weeklyTarget

      const metTarget = daysTrainedThisWeek >= effectiveTarget

      if (metTarget) {
        this.streakWeeks += 1
      } else {
        this.streakWeeks = 0
      }

      // Apply pending target change (it takes effect this Monday)
      if (this.pendingTargetChange !== null) {
        const isDecrease = this.pendingTargetChange < this.weeklyTarget
        this.weeklyTarget = this.pendingTargetChange
        this.pendingTargetChange = null
        // Only decreasing resets streak — increasing is more ambitious, not gaming
        if (isDecrease) {
          this.streakWeeks = metTarget ? 1 : 0
        }
      }

      // Record streak history entry
      this.streakHistory.push({
        weekStart: weekStart.slice(0, 10),
        streakCount: this.streakWeeks,
        weeklyTarget: this.weeklyTarget,
      })

      // Trim history to ~6 months (26 weeks)
      if (this.streakHistory.length > 26) {
        this.streakHistory = this.streakHistory.slice(-26)
      }

      this._persist()
      this._syncToSupabase()
    },

    // --- Streak Catch-up ---

    /**
     * Evaluate all weeks that haven't been evaluated since the last recorded week.
     * Called on app startup to catch up if the user hasn't opened the app.
     *
     * @param setDates - flat array of date strings (YYYY-MM-DD) from all workout sets
     * @param now - current date (injectable for testing)
     */
    evaluatePendingWeeks(setDates: string[], now: Date = new Date()) {
      const currentMonday = getMonday(now)
      const lastEvaluated = latestStreakEntry(this.streakHistory)?.weekStart ?? null

      // Determine the first Monday we need to evaluate
      let evalMonday: Date
      if (lastEvaluated) {
        // Start from the Monday after the last evaluated week
        evalMonday = new Date(lastEvaluated + 'T00:00:00Z')
        evalMonday.setUTCDate(evalMonday.getUTCDate() + 7)
      } else {
        // No history — find the earliest set's week, or skip if no sets
        const earliest = setDates.reduce<string | null>((min, d) => {
          return min === null || d < min ? d : min
        }, null)
        if (!earliest) return
        // Normalize to a local day key (bare keys pass through; timestamps go
        // through setDayKey), then parse at LOCAL midnight — `new Date('YYYY-
        // MM-DD')` is UTC midnight, which getMonday's local read would shift
        // back a day in negative-offset timezones (LIFT-1214).
        const earliestKey = earliest.length === 10 ? earliest : setDayKey(earliest)
        evalMonday = getMonday(new Date(earliestKey + 'T00:00:00'))
      }

      // Evaluate each complete week up to (but not including) the current week
      while (evalMonday.getTime() < currentMonday.getTime()) {
        const weekStart = toDateKey(evalMonday)
        const sunday = new Date(evalMonday)
        sunday.setUTCDate(sunday.getUTCDate() + 6)
        const weekEnd = toDateKey(sunday)

        const days = getTrainingDaysInWeek(setDates, weekStart, weekEnd)
        this.evaluateWeek(days, weekStart)

        evalMonday.setUTCDate(evalMonday.getUTCDate() + 7)
      }
    },

    /**
     * Re-evaluate all streak history from scratch using the current weeklyTarget.
     * Use when the target was corrupted (e.g., Supabase restored a stale default).
     */
    reEvaluateStreaks(setDates: string[], now: Date = new Date()) {
      this.streakHistory = []
      this.streakWeeks = 0
      this.pendingTargetChange = null
      this.evaluatePendingWeeks(setDates, now)
    },
  },
})

// --- Module-level helpers ---

/**
 * Count unique training days in a Mon-Sun week.
 * Uses binary search on sorted dates for O(log n + k) instead of O(n).
 * Exported for testing; used by evaluatePendingWeeks.
 *
 * @param sortedDates - YYYY-MM-DD date strings, must be sorted ascending
 */
export function getTrainingDaysInWeek(
  sortedDates: string[],
  weekStartDate: string,  // YYYY-MM-DD (Monday)
  weekEndDate: string,    // YYYY-MM-DD (Sunday)
): number {
  if (sortedDates.length === 0) return 0

  // Binary search for the first date >= weekStartDate
  let lo = 0, hi = sortedDates.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (sortedDates[mid].slice(0, 10) < weekStartDate) lo = mid + 1
    else hi = mid
  }

  // Walk forward counting unique days until we pass weekEndDate
  const days = new Set<string>()
  for (let i = lo; i < sortedDates.length; i++) {
    const dateKey = sortedDates[i].slice(0, 10)
    if (dateKey > weekEndDate) break
    days.add(dateKey)
  }
  return days.size
}

/**
 * Get the Monday of the week containing the given date's LOCAL calendar day.
 *
 * LIFT-1214: this used UTC calendar components, so a US user opening the app
 * on Sunday evening (already Monday in UTC) had the current week treated as
 * complete BEFORE their Sunday session was counted — evaluateWeek closed the
 * week as missed and reset the streak. Set-date keys are local days (#746),
 * so the week boundary must be local too.
 *
 * The returned Date is anchored at UTC midnight of that local Monday: only
 * the first line reads local components; all stepping (setUTCDate) and
 * formatting (toDateKey) stay in exact UTC space, immune to DST arithmetic.
 */
function getMonday(date: Date): Date {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  const day = d.getUTCDay()
  const diff = (day + 6) % 7
  d.setUTCDate(d.getUTCDate() - diff)
  return d
}

/** Format a Date as YYYY-MM-DD (UTC). */
function toDateKey(date: Date): string {
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

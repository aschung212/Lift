import { ref } from 'vue'
import { supabase, isPreviewMode } from './supabase'
import type { Database } from './database.types'
import { logError, logWarn } from './logger'
import { broadcastQueuedWrites, broadcastSyncStatus, type QueuedWrite } from './crossTabSync'
import { backupToIDB, restoreFromIDB, updateInIDB } from './durableStorage'
import { isAuthError, ensureFreshSession } from './sessionHealth'
import { isRetryableSyncFailure } from './syncStatus'
import { publishSyncQueueStats } from './syncActivity'
import { isPlainObject } from './storage'
import { uuid } from './uuid'

type SyncOperation = () => PromiseLike<unknown>

/** The public schema's writable tables, keyed by name (LIFT-948). */
type PublicTables = Database['public']['Tables']

/**
 * Table names a journaled descriptor may target — bound to the generated
 * Supabase schema (LIFT-948). Modeling this as `keyof PublicTables` instead of
 * a bare `string` means a descriptor built with a misspelled or stale table name
 * fails typechecking at the producer instead of at runtime against the server.
 */
export type SyncTable = keyof PublicTables

/**
 * Serializable description of a single-table Supabase mutation, with its `row`
 * / `values` / `match` typed against that table's generated Insert / Update /
 * Row shapes (LIFT-948). Generic over the specific table `T` so the table
 * literal is linked to the column names allowed in the payload — a descriptor
 * carrying a column that doesn't exist on `T` no longer compiles.
 */
export type SyncDescriptorFor<T extends SyncTable> =
  | { op: 'upsert'; table: T; row: PublicTables[T]['Insert'] }
  | {
      op: 'update'
      table: T
      values: PublicTables[T]['Update']
      match: Partial<PublicTables[T]['Row']>
    }

/**
 * Serializable description of a Supabase mutation (LIFT-706, hardened in
 * LIFT-948).
 *
 * The in-memory queue holds closures, which cannot survive a tab close or
 * app restart. To harden offline writes — where every logged set is hard-won
 * data — a closure may be accompanied by a `SyncDescriptor`: a plain,
 * JSON-serializable record of the same mutation. Descriptors are journaled to
 * IndexedDB so that pending writes can be rehydrated and replayed after the
 * app reopens, even if the original closure (and its captured scope) is gone.
 *
 * Only idempotent shapes are modeled (upsert / update), matching the
 * idempotency invariant enforced in architecturalInvariants.test.ts — replay
 * is safe because re-running an upsert or a targeted update is a no-op once the
 * server already holds the value.
 *
 * The union is distributed over every known table so the discriminating `table`
 * literal is tied to the payload columns for that specific table, rather than
 * modeling rows as an untyped `Record<string, unknown>`.
 */
export type SyncDescriptor = { [T in SyncTable]: SyncDescriptorFor<T> }[SyncTable]

interface JournalEntry {
  descriptor: SyncDescriptor
  isDelete: boolean
  /**
   * Names this one write. Every tab shares the journal on disk (#1574), so a
   * tab removes an entry only while it is still the write that tab sent. A later
   * write sorts after an earlier one. Absent on entries an older version wrote.
   */
  writeId?: string
}

/** One journaled entry as persisted on disk. */
interface PersistedEntry extends JournalEntry {
  key: string
}

/**
 * On-disk shape of the durable journal (LIFT-1132). The entry list is wrapped in
 * a versioned envelope so a journal written under an older schema generation can
 * be detected and discarded on rehydrate rather than replayed with stale column
 * names. Pre-LIFT-1132 journals were persisted as a bare `PersistedEntry[]`;
 * `rehydrate()` still reads that legacy shape (see below).
 */
interface PersistedJournal {
  version: number
  entries: PersistedEntry[]
}

/** IndexedDB key (in the shared durable-storage keyval store) for the queue journal. */
const JOURNAL_KEY = 'lift-sync-journal'

/**
 * Schema generation of journaled descriptors (LIFT-1132).
 *
 * Journaled writes are replayed after an app auto-update — potentially across a
 * schema migration that renamed or removed a column. The per-column allowlist
 * (LIFT-785) already drops a descriptor carrying a column the app no longer
 * knows, but that is a field-level check; this version tag is a coarser,
 * whole-journal guard. `rehydrate()` discards any journal whose stamped version
 * doesn't match, rather than replaying descriptors built against a schema this
 * build no longer speaks — which would otherwise surface as silent PostgREST
 * failures that TypeScript can't catch on a runtime-rebuilt query.
 *
 * BUMP THIS only for a BREAKING descriptor change — a column rename, a table
 * drop, or a changed key/match shape — where replaying an old descriptor is
 * unsafe. Do NOT bump for a purely additive column: an old descriptor that
 * simply omits a new column still upserts cleanly, and bumping would needlessly
 * drop legitimate pending offline writes.
 */
export const JOURNAL_SCHEMA_VERSION = 1

/**
 * Allowlist of tables (and their writable columns) that a journaled descriptor
 * is permitted to target on replay (LIFT-785).
 *
 * The journal lives in IndexedDB, which is user-writable. `rehydrate()` replays
 * whatever was persisted, and `executeDescriptor` casts the typed client to a
 * loose surface to target a dynamic table name — so without validation a
 * tampered (or corrupted) journal entry could issue an upsert/update against an
 * arbitrary table or column, with RLS as the only backstop. This allowlist is a
 * client-side defense-in-depth layer: only the tables the app actually journals
 * and only their real columns are replayable; anything else is dropped before a
 * query is ever built.
 *
 * Keep this in sync with the descriptor producers — `src/stores/workout.ts`
 * (`_buildExerciseUpsert`, `_enqueueSetUpsert`, `_enqueueSoftDelete`,
 * `_enqueueRestore`), `src/stores/bodyweight.ts` (`_enqueueEntryUpsert`,
 * `_enqueueEntrySoftDelete`, `_enqueueEntryRestore`), `preferences._persist`
 * and `progression._syncToSupabase` (LIFT-1239).
 */
const REPLAYABLE_COLUMNS: Record<string, ReadonlySet<string>> = {
  exercises: new Set([
    'id', 'user_id', 'name', 'tags', 'archived_at',
    'input_mode', 'bar_weight', 'plate_count_mode', 'intensity_max_reps',
    // Every column below is ALWAYS present in the `_buildExerciseUpsert` row,
    // so a journaled exercise upsert carries them all. `isAllowedColumnMap`
    // rejects the WHOLE descriptor if any single key is missing here, so one
    // omission silently discards every journaled exercise write on rehydrate()
    // — defeating the durable queue for the exact offline case it exists for.
    // `equipment` (#931), `gyms` (#961) and `plate_count_mode` (LIFT-783) were
    // the original drift (LIFT-1039); `notes` (#619) and `bodyweight_loaded`
    // (LIFT-834) drifted in the same way while this fix sat unmerged.
    // This set MUST stay in lockstep with `_buildExerciseUpsert`.
    'equipment', 'gyms', 'notes', 'bodyweight_loaded', 'deleted_at',
    // Retired in #770 but the DB column still exists (left dormant, never
    // dropped). Tolerated so an offline write journaled by a pre-#770 client
    // still replays after an upgrade instead of being silently dropped.
    'warmup_scheme',
  ]),
  sets: new Set([
    'id', 'user_id', 'exercise_id', 'date', 'weight', 'reps',
    'estimated_1rm', 'deleted_at',
    // Real log-time timestamp sent by _enqueueSetUpsert (#846) so an offline set
    // logged at 6pm keeps its training time when replayed after a reload rather
    // than inheriting the later sync time. Must be allowlisted or the journaled
    // descriptor is dropped on rehydrate() — defeating the durable queue for the
    // exact offline-then-sync case it exists for.
    'created_at',
    // "Went for one more rep and missed it" (#1271) — ALWAYS sent by
    // _enqueueSetUpsert, so it must be allowlisted or every journaled set
    // upsert is discarded wholesale on rehydrate().
    'attempted_next_rep',
    'bodyweight',
  ]),
  // LIFT-1239: the three tables below journal too, so a bodyweight entry /
  // weekly goal / settings change made offline survives a close before the flush.
  bodyweight_entries: new Set([
    'id', 'user_id', 'date', 'weight', 'deleted_at',
  ]),
  user_preferences: new Set(['user_id', 'preferences', 'updated_at']),
  // Wider than what the store sends now: a journal written before XP was
  // removed still names those columns, and must replay rather than be dropped.
  user_progression: new Set([
    'user_id', 'total_xp', 'streak_weeks', 'weekly_target',
    'pending_target_change', 'show_progression', 'progression_enabled',
    'unlocked_themes', 'starter_theme', 'starter_confirmed', 'epoch',
    'streak_history', 'xp_per_set', 'bodyweight_xp_dates', 'updated_at',
  ]),
}

/**
 * Upsert conflict targets for tables whose upsert key is NOT the primary key
 * (LIFT-1239).
 *
 * `user_preferences` has a surrogate `id uuid primary key` plus a separate
 * `unique(user_id)` constraint, and the app upserts a row with no `id`. Without
 * an explicit conflict target Postgres resolves against the PK, generates a new
 * `id`, and then violates `unique(user_id)` — so a replayed preferences write
 * would fail forever. Every other journaled table upserts on its primary key,
 * where PostgREST's default conflict target is already correct.
 *
 * Deliberately a client-side constant rather than a field on the descriptor:
 * the journal is user-writable IndexedDB, and a conflict target supplied by a
 * tampered entry would let a replay resolve against an attacker-chosen column.
 * MUST match the `onConflict` option used at the call site in
 * `src/stores/preferences.ts` (asserted structurally in syncQueueJournal.test.ts).
 */
const UPSERT_CONFLICT_TARGET: Record<string, string> = {
  user_preferences: 'user_id',
}

/** True when `obj` is a non-empty plain map whose keys are all in `allowed`. */
function isAllowedColumnMap(obj: unknown, allowed: ReadonlySet<string>): boolean {
  if (!isPlainObject(obj)) return false
  const keys = Object.keys(obj)
  // Empty maps are rejected: an empty upsert row is meaningless, and an empty
  // update `match` would target EVERY row in the table — exactly the kind of
  // unbounded write this allowlist exists to prevent.
  if (keys.length === 0) return false
  return keys.every(col => allowed.has(col))
}

/**
 * Validate that a descriptor is safe to replay (LIFT-785): a known op, an
 * allowlisted table, and only writable columns of that table in its row /
 * values / match. Used both as the gate in `rehydrate()` (drop + warn) and as
 * the final guard inside `executeDescriptor` (no-op) so a bad descriptor can
 * never reach Supabase regardless of how it was enqueued.
 */
export function isReplayableDescriptor(descriptor: unknown): descriptor is SyncDescriptor {
  if (!descriptor || typeof descriptor !== 'object') return false
  const d = descriptor as Record<string, unknown>
  if (typeof d.table !== 'string') return false
  const allowed = REPLAYABLE_COLUMNS[d.table]
  if (!allowed) return false
  if (d.op === 'upsert') return isAllowedColumnMap(d.row, allowed)
  if (d.op === 'update') {
    return isAllowedColumnMap(d.values, allowed) && isAllowedColumnMap(d.match, allowed)
  }
  return false
}

/**
 * The one place the dynamically-dispatched table name defeats the strongly-typed
 * client surface (LIFT-948). A descriptor's `table` is only known at runtime, so
 * `supabase.from(table)` can't be resolved to a single table's builder type —
 * this helper isolates that single `any` cast rather than letting it leak across
 * `executeDescriptor`. Callers reach it only after `isReplayableDescriptor` has
 * bounded `table` to the known allowlist.
 */
function fromTable(table: SyncTable) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (supabase as any).from(table)
}

/**
 * Rebuild a runnable Supabase operation from its serializable descriptor.
 * Used to replay journaled writes after a reload. Returns a no-op promise when
 * Supabase is unavailable so replay degrades gracefully offline, or when the
 * descriptor falls outside the replay allowlist (LIFT-785).
 */
export function executeDescriptor(descriptor: SyncDescriptor): PromiseLike<unknown> {
  if (!supabase) return Promise.resolve()
  if (!isReplayableDescriptor(descriptor)) {
    logWarn('Refusing to execute sync descriptor outside the replay allowlist', {
      op: (descriptor as { op?: unknown } | null)?.op,
      table: (descriptor as { table?: unknown } | null)?.table,
    })
    return Promise.resolve()
  }
  if (descriptor.op === 'upsert') {
    const onConflict = UPSERT_CONFLICT_TARGET[descriptor.table]
    return onConflict
      ? fromTable(descriptor.table).upsert(descriptor.row, { onConflict })
      : fromTable(descriptor.table).upsert(descriptor.row)
  }
  let query = fromTable(descriptor.table).update(descriptor.values)
  for (const [col, val] of Object.entries(descriptor.match)) {
    query = val === null ? query.is(col, null) : query.eq(col, val)
  }
  return query
}

/** Later writes sort after earlier ones. */
const newWriteId = (): string => `${Date.now()}-${uuid()}`

/** Stands for whichever write the journal holds for a key. */
const ANY_WRITE = '*'

function serializeJournal(entries: PersistedEntry[]): string {
  return JSON.stringify({ version: JOURNAL_SCHEMA_VERSION, entries } satisfies PersistedJournal)
}

/**
 * The journal as stored, with its version. Two shapes exist: the envelope, and
 * the bare entry list written before LIFT-1132, which counts as current because
 * dropping valid unsent writes would be worse than replaying them. Anything
 * unreadable is an empty journal, and so are the entries of another version.
 */
function readJournal(raw: string | null): PersistedJournal {
  const empty = { version: JOURNAL_SCHEMA_VERSION, entries: [] }
  if (!raw) return empty
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return empty
  }
  const stored = Array.isArray(parsed) ? { ...empty, entries: parsed } : parsed
  if (!isPlainObject(stored) || !Array.isArray(stored.entries)) return empty
  const version = typeof stored.version === 'number' ? stored.version : 0
  if (version !== JOURNAL_SCHEMA_VERSION) return { version, entries: [] }
  const isEntry = (e: unknown): e is PersistedEntry => isPlainObject(e) && typeof e.key === 'string' && !!e.descriptor
  return { version, entries: stored.entries.filter(isEntry) }
}

/** Reactive sync status for UI indicators. */
export const syncStatus = ref<'synced' | 'syncing' | 'error' | 'offline'>('synced')

/**
 * Does the browser report no connectivity?
 *
 * Deliberately `=== false` rather than `!navigator.onLine`: the flag is only
 * trustworthy in one direction. `false` means there is no network interface at
 * all, so a request provably cannot land; `true` merely means an interface
 * exists and says nothing about whether the uplink works (a captive portal, a
 * gym dead spot where the radio is still associated). Everything gated on this
 * therefore treats `false` as "definitely can't", never `true` as "definitely
 * can" — the latter case is still handled by the ordinary failure path.
 */
function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

// Rate limiting: max operations per window
const RATE_LIMIT_MAX = 200
const RATE_LIMIT_WINDOW = 60_000 // 1 minute
let _rateCount = 0
let _rateResetTimer: ReturnType<typeof setTimeout> | null = null
// Deferred operations that exceeded the rate limit — processed in the next window
const _deferredOps = new Map<string, SyncOperation>()

// Circuit breaker: defense-in-depth against runaway delete storms.
//
// Motivation: the SEV1 on 2026-04-12 destroyed ~40-60% of one user's
// workout data because a client dedup heuristic broadcast DELETEs from
// _fetchFromSupabase every sync cycle. PR #338 removed that specific
// code path; PR #354 added behavioral regression coverage. This breaker
// is the third layer: even if a future bug reintroduces runaway deletes,
// the breaker trips after N deletes in a short window, blocks further
// deletes for a cool-down period, and raises a Sentry error so we find
// out before data is lost.
//
// Thresholds are deliberately loose — a user deleting one set at a time
// or one whole exercise (2 ops) never gets near 20/10s. Only bug-shaped
// delete patterns trip the breaker.
const CIRCUIT_BREAKER_ENABLED = true
const CIRCUIT_BREAKER_WINDOW_MS = 10_000
const CIRCUIT_BREAKER_THRESHOLD = 20
const CIRCUIT_BREAKER_COOLDOWN_MS = 60_000
let _deleteTimestamps: number[] = []
let _circuitOpenUntil = 0
let _circuitTripCount = 0

/**
 * Batches and debounces Supabase sync operations with retry.
 *
 * Enqueued operations are held for `flushDelay` ms. If more operations
 * arrive within that window the timer resets, coalescing rapid mutations
 * into a single flush. Operations sharing the same `key` are deduplicated
 * — only the latest version runs.
 *
 * Failed operations are retried with exponential backoff up to `maxRetries`.
 */
export class SyncQueue {
  private _queue = new Map<string, SyncOperation>()
  private _timer: ReturnType<typeof setTimeout> | null = null
  private _retryTimer: ReturnType<typeof setTimeout> | null = null
  private _flushDelay: number
  private _flushing = false
  private _retryQueue = new Map<string, { op: SyncOperation; attempt: number }>()
  private _maxRetries = 5
  private _attemptMap = new Map<string, number>()
  // Durable mirror of pending operations keyed identically to _queue. Only
  // operations enqueued WITH a descriptor are journaled; descriptor-less
  // callers (e.g. fire-and-forget telemetry) keep the legacy in-memory-only
  // behavior and never touch IndexedDB.
  private _journal = new Map<string, JournalEntry>()
  // What this tab changed since it last wrote the journal to disk: keys it set,
  // and the writes it finished, by key.
  private _journalSets = new Set<string>()
  private _journalDone = new Map<string, string | undefined>()
  // Bumped when the session ends, so a batch still in flight can tell.
  private _session = 0
  private _bookkeepingScheduled = false
  // Keys whose most recent flush ended in a NON-retryable failure — a request
  // the server understood and refused (LIFT-1321). `replayJournal()` skips
  // these: their durable record is deliberately retained for the next launch
  // (LIFT-1229, which recovers the LIFT-1169 code-ahead-of-schema window), but
  // re-issuing them on every reconnect/resume within THIS session can only
  // reproduce the same refusal — and would log a fresh Sentry error each time.
  // Cleared by `enqueue`, so a genuine new write on the key starts over.
  private _permanentFailures = new Set<string>()
  // Keys whose op is mid-flight. `flush()` clears `_queue` before awaiting, so
  // without this a write enqueued DURING a flush would publish its in-flight
  // siblings as `stranded` — and stranded writes light the sync indicator
  // (LIFT-1323), so a routine mid-flush set would flash "Sync failed".
  private _inFlightKeys = new Set<string>()
  // One-shot `online` listener, armed only while the queue is parked offline.
  private _onlineResume: (() => void) | null = null

  /**
   * Publish the reactive snapshot the sync-status UI reads (LIFT-1323).
   *
   * `stranded` is every journaled key with no live attempt behind it: not
   * queued, not awaiting retry, not rate-limit deferred, not in flight. Those
   * are writes that gave up — retries exhausted, or a refusal the server will
   * repeat — and their durable entry is retained for the next launch
   * (LIFT-1229) with nothing in between telling the user.
   *
   * Call after every transition that can change the queue or the journal. This
   * is a DISPLAY signal, so a missed call costs a stale count until the next
   * transition, never correctness.
   */
  private _publishStats(): void {
    let stranded = 0
    for (const key of this._journal.keys()) {
      if (
        this._queue.has(key)
        || this._retryQueue.has(key)
        || this._inFlightKeys.has(key)
        || _deferredOps.has(key)
      ) continue
      stranded++
    }
    publishSyncQueueStats({ pending: this.pending, journaled: this._journal.size, stranded })
  }

  constructor(flushDelay = 1000) {
    this._flushDelay = flushDelay
  }

  /**
   * Resume a parked queue the instant connectivity returns (LIFT-1322).
   *
   * The queue owns this rather than leaning on `useSyncRecovery`'s `online`
   * listener, because that one is rate-limited to one run per
   * `REFETCH_COOLDOWN_MS` — an `online` event landing seconds after a resume
   * re-fetch is simply dropped, which would leave the parked writes parked for
   * the rest of the session. Draining its own backlog is the queue's business.
   */
  private _armOnlineResume(): void {
    if (this._onlineResume) return
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
    const handler = () => {
      this._disarmOnlineResume()
      if (this._queue.size > 0) this._scheduleFlush()
    }
    this._onlineResume = handler
    window.addEventListener('online', handler)
  }

  private _disarmOnlineResume(): void {
    if (!this._onlineResume) return
    window.removeEventListener('online', this._onlineResume)
    this._onlineResume = null
  }

  /**
   * Write this tab's changes into the journal on disk (fire-and-forget).
   *
   * The journal is one record shared by every tab, so only the difference goes
   * in. Writing this tab's whole journal over it dropped whatever another tab
   * had not sent yet (#1574).
   */
  private _persistJournal(): void {
    if (this._journalSets.size === 0 && this._journalDone.size === 0) return
    const written = [...this._journalSets].flatMap(key => {
      const entry = this._journal.get(key)
      return entry ? [{ key, ...entry }] : []
    })
    const done = this._journalDone
    this._journalSets = new Set()
    this._journalDone = new Map()
    try {
      updateInIDB(JOURNAL_KEY, stored => {
        const entries = new Map(readJournal(stored).entries.map(entry => [entry.key, entry]))
        for (const [key, writeId] of done) {
          if (writeId === ANY_WRITE || entries.get(key)?.writeId === writeId) entries.delete(key)
        }
        for (const entry of written) entries.set(entry.key, entry)
        return serializeJournal([...entries.values()])
      })
      if (written.length > 0) broadcastQueuedWrites(written.map(({ key, writeId }) => [key, writeId ?? '']))
    } catch {
      // Serialization/IDB failure must never break the in-memory queue.
    }
  }

  /**
   * Another tab queued these writes. Drop this tab's older write of the same row:
   * the newer one was made from storage both share, so it already includes it,
   * and sent second the older one would undo it.
   */
  yieldTo(writes: readonly QueuedWrite[]): void {
    for (const [key, writeId] of writes) {
      const own = this._journal.get(key)
      if (!own || (own.writeId ?? '') >= writeId) continue
      this._journal.delete(key)
      this._journalSets.delete(key)
      this._queue.delete(key)
      this._retryQueue.delete(key)
      _deferredOps.delete(key)
    }
    this._publishStats()
  }

  /**
   * Drop the queued writes for these rows, in every tab: the row above them is
   * being deleted, and one sent late would land on the server after that.
   * Returns the ones this tab held, which an undo has to queue again.
   */
  discard(keys: readonly string[]): string[] {
    if (keys.length === 0) return []
    const held = keys.filter(key => this._journal.has(key))
    const writes = keys.map((key): QueuedWrite => [key, newWriteId()])
    this.yieldTo(writes)
    for (const key of keys) this._journalDone.set(key, ANY_WRITE)
    this._scheduleBookkeeping()
    broadcastQueuedWrites(writes)
    return held
  }

  /** Record (or replace) a journal entry. The caller schedules the write. */
  private _journalSet(key: string, descriptor: SyncDescriptor, isDelete: boolean): void {
    this._journal.set(key, { descriptor, isDelete, writeId: newWriteId() })
    this._journalSets.add(key)
  }

  /**
   * Persist the journal and publish stats once for every write enqueued in the
   * same synchronous pass (#1536). Both walk the whole journal, so doing them
   * per write made a loop that queues one write per set (a re-push after a lost
   * import, turning on bodyweight loading) quadratic, and froze the UI.
   *
   * A microtask, not a timer: it runs before the browser can handle another
   * event or unload the page, so the durable record is no later than it was.
   */
  private _scheduleBookkeeping(): void {
    if (this._bookkeepingScheduled) return
    this._bookkeepingScheduled = true
    queueMicrotask(() => {
      this._bookkeepingScheduled = false
      this._persistJournal()
      this._publishStats()
    })
  }

  /**
   * Delete a key's journal entry only if it is still the exact entry captured
   * at flush time (LIFT-1213). _journalSet stores a fresh object per write, so
   * identity inequality means a newer same-key write replaced the entry while
   * the flush was in flight — that newer durable record must survive.
   */
  private _journalDeleteIfCurrent(key: string, snapshot: JournalEntry | undefined): boolean {
    if (!snapshot || this._journal.get(key) !== snapshot) return false
    this._journalSets.delete(key)
    this._journalDone.set(key, snapshot.writeId)
    return this._journal.delete(key)
  }

  /**
   * Classify a settled op result into a failure, or null when the write landed.
   *
   * A rejection is always a failure. The subtle half is the *fulfilled* one:
   * postgrest-js catches every fetch rejection internally and RESOLVES
   * `{ error: { message: 'TypeError: Failed to fetch', code: '' }, status: 0 }`,
   * so a Supabase mutation essentially never rejects on network failure — and it
   * resolves `{ error }` for RLS denials, constraint violations and 5xx too.
   *
   * This method used to count a resolved error as SUCCESS unless it was an auth
   * error (the narrow LIFT-784 fix), which made the most common failure class in
   * the app invisible: an offline flush one second after logging a set cleared
   * the retry counter, DELETED the durable journal entry, and reported 'synced'
   * (LIFT-1321). Every piece of the retry/backoff + journal-retention machinery
   * was therefore unreachable for exactly the case it was built for. Sets happened
   * to survive via the read-path reconciliation in `_fetchFromSupabase`, but
   * preferences (a remote-wins blob with no reconciliation) lost the write outright.
   *
   * ANY truthy resolved error is now a failure; `isRetryableSyncFailure` decides
   * only whether it is worth *retrying* in-session. The journal is retained
   * either way (LIFT-1229).
   */
  private _settleFailure(
    result: PromiseSettledResult<unknown>,
  ): { error: unknown; retryable: boolean; auth: boolean } | null {
    if (result.status === 'rejected') {
      // A throw carries no response envelope, so classify off the error alone.
      // A bare `Error` with no code stays retryable — the pre-LIFT-1321
      // rejection behavior.
      return {
        error: result.reason,
        retryable: isRetryableSyncFailure(result.reason),
        auth: isAuthError(result.reason),
      }
    }
    const val = result.value as { error?: unknown; status?: unknown } | null | undefined
    if (!val || typeof val !== 'object') return null
    const error = val.error
    if (!error) return null
    // `isAuthError` reads the error BODY, which for PostgREST carries PGRST301
    // on an expiry — but the HTTP status lives on the envelope beside it, so a
    // 401 with a body this app can't parse (an API gateway, a proxy) would
    // otherwise skip the once-per-batch session refresh entirely.
    return {
      error,
      retryable: isRetryableSyncFailure(error, val.status),
      auth: isAuthError(error) || val.status === 401,
    }
  }

  /**
   * Add an operation to the queue. If `key` matches an existing entry,
   * the previous operation is replaced (last-write-wins).
   *
   * Pass a `descriptor` to make the write durable across reloads: it is
   * journaled to IndexedDB immediately and removed once the op flushes
   * successfully. If the op instead exhausts its in-session retries the
   * journal entry is RETAINED (LIFT-1229) so it replays on the next launch
   * via `rehydrate()` rather than being lost. Omit the descriptor for
   * in-memory-only writes (the legacy behavior).
   */
  enqueue(key: string, op: SyncOperation, descriptor?: SyncDescriptor): void {
    if (!supabase || isPreviewMode.value) return
    // Journal first — before rate-limit deferral — so the durable record
    // exists the instant the user acts, even if execution is deferred.
    if (descriptor) this._journalSet(key, descriptor, false)
    // Rate limiting
    _rateCount++
    if (!_rateResetTimer) {
      _rateResetTimer = setTimeout(() => {
        _rateCount = 0
        _rateResetTimer = null
        // Re-enqueue deferred operations through the rate-limited path.
        // Take a snapshot and clear first to avoid infinite deferral loops.
        if (_deferredOps.size > 0) {
          const batch = new Map(_deferredOps)
          _deferredOps.clear()
          for (const [k, v] of batch) {
            this.enqueue(k, v)
          }
        }
      }, RATE_LIMIT_WINDOW)
    }
    if (_rateCount > RATE_LIMIT_MAX) {
      logWarn('Sync rate limit exceeded, deferring operation', { key })
      _deferredOps.set(key, op)
      this._scheduleBookkeeping()
      return
    }
    this._queue.set(key, op)
    this._retryQueue.delete(key)
    // A fresh write on the key carries a new payload, so a previous permanent
    // refusal says nothing about this one — it must not stay barred from
    // journal replay (LIFT-1322). `replayJournal()` never reaches here for a
    // barred key: it filters them out rather than re-enqueuing them.
    this._permanentFailures.delete(key)
    this._scheduleBookkeeping()
    this._scheduleFlush()
  }

  /**
   * Enqueue a server-side DELETE operation. Identical to `enqueue` except
   * the call is counted against the delete circuit breaker — if more than
   * CIRCUIT_BREAKER_THRESHOLD deletes are enqueued within
   * CIRCUIT_BREAKER_WINDOW_MS, the breaker opens: subsequent deletes are
   * blocked for CIRCUIT_BREAKER_COOLDOWN_MS and a Sentry error is raised.
   *
   * All delete call sites in the app should go through this method, NOT
   * plain `enqueue`, so they are visible to the breaker. See the
   * structural test in syncQueue.test.ts that enforces this.
   */
  enqueueDelete(key: string, op: SyncOperation, descriptor?: SyncDescriptor): void {
    if (!supabase || isPreviewMode.value) return

    // Re-enqueuing a delete for a key that's already pending is the SAME logical
    // delete being refreshed (e.g. rehydrate() replays a journaled delete and
    // then _fetchFromSupabase's tombstone pass re-enqueues it before the queue
    // flushes). Those must NOT each push a fresh timestamp into the breaker, or
    // a handful of pending offline deletes would falsely trip the SEV1 guard.
    // The breaker only needs to see genuinely NEW (distinct-key) deletes — a
    // real delete storm still has distinct keys and still trips.
    const alreadyPending = this._queue.has(key) || this._retryQueue.has(key)

    if (CIRCUIT_BREAKER_ENABLED && !alreadyPending) {
      const now = Date.now()

      // Circuit is currently open (in cool-down): block the delete.
      if (now < _circuitOpenUntil) {
        logWarn('Sync delete circuit breaker open — blocking delete', {
          key,
          ms_until_reset: _circuitOpenUntil - now,
          trip_count: _circuitTripCount,
        })
        syncStatus.value = 'error'
        broadcastSyncStatus('error')
        return
      }

      // Prune timestamps outside the rolling window before counting.
      _deleteTimestamps = _deleteTimestamps.filter(
        t => now - t < CIRCUIT_BREAKER_WINDOW_MS,
      )

      // Trip the breaker if we're about to cross the threshold.
      if (_deleteTimestamps.length >= CIRCUIT_BREAKER_THRESHOLD) {
        _circuitOpenUntil = now + CIRCUIT_BREAKER_COOLDOWN_MS
        _circuitTripCount++
        logError(
          new Error(
            `Sync delete circuit breaker tripped: ${_deleteTimestamps.length} deletes in ${CIRCUIT_BREAKER_WINDOW_MS}ms (threshold ${CIRCUIT_BREAKER_THRESHOLD})`,
          ),
          {
            source: 'SyncQueue.enqueueDelete',
            count: _deleteTimestamps.length,
            window_ms: CIRCUIT_BREAKER_WINDOW_MS,
            threshold: CIRCUIT_BREAKER_THRESHOLD,
            cooldown_ms: CIRCUIT_BREAKER_COOLDOWN_MS,
            blocked_key: key,
            trip_count: _circuitTripCount,
          },
        )
        syncStatus.value = 'error'
        broadcastSyncStatus('error')
        return
      }

      _deleteTimestamps.push(now)
    }

    // Journal the delete (isDelete:true) only after the breaker has cleared it,
    // so a blocked delete is never replayed. enqueue() is then called WITHOUT a
    // descriptor so it won't overwrite this entry as a non-delete.
    if (descriptor) this._journalSet(key, descriptor, true)
    this.enqueue(key, op)
  }

  /** Immediately flush all pending operations. */
  async flush(): Promise<void> {
    if (this._timer) {
      clearTimeout(this._timer)
      this._timer = null
    }
    if (this._flushing || this._queue.size === 0) return

    // PARK, don't attempt, while the browser reports no connectivity
    // (LIFT-1322). The queue is kept intact and no attempt is counted, so the
    // five-retry budget — which exhausts in ~31 seconds of exponential backoff
    // — is spent on requests that could actually land rather than on a dead
    // radio. Before this, any offline stretch longer than about half a minute
    // dropped every in-memory op and left its journal entry stranded until the
    // next COLD START, so a lifter who trained through a dead spot and walked
    // back into signal kept stale server state for the rest of the session.
    //
    // The complementary half is `replayJournal()`: this gate only helps when
    // the browser KNOWS it is offline, and `navigator.onLine` is frequently
    // true on a dead uplink (see `isOffline`).
    if (isOffline()) {
      this._armOnlineResume()
      syncStatus.value = 'offline'
      broadcastSyncStatus('offline')
      this._publishStats()
      return
    }

    this._flushing = true
    const session = this._session
    syncStatus.value = 'syncing'
    broadcastSyncStatus('syncing')
    const entries = [...this._queue.entries()]
    // Identity snapshot of each key's journal entry at flush time (LIFT-1213).
    // A same-key enqueue that lands while the flush below is awaited REPLACES
    // the journal object (_journalSet always stores a fresh object). Guarding
    // the completion-time deletes on identity stops the OLD write's completion
    // from deleting the NEWER write's durable record — which would silently
    // lose the correction if the app reloaded before the next flush.
    const journalSnapshots = entries.map(([key]) => this._journal.get(key))
    this._queue.clear()
    for (const [key] of entries) this._inFlightKeys.add(key)

    try {
      const results = await Promise.allSettled(
        entries.map(([, op]) => op()),
      )
      // The session ended meanwhile. A retry would run without its account,
      // and any write that did not land is still in the journal.
      if (session !== this._session) return
      let hasFailure = false
      let sawAuthError = false
      let journalChanged = false
      results.forEach((result, i) => {
        const key = entries[i][0]
        const failure = this._settleFailure(result)
        if (!failure) {
          // Clear retry counter on success so future failures get full retries
          this._attemptMap.delete(key)
          this._permanentFailures.delete(key)
          // Write durably landed on the server — drop its journal entry,
          // unless a newer same-key write superseded it mid-flight (LIFT-1213).
          if (this._journalDeleteIfCurrent(key, journalSnapshots[i])) journalChanged = true
          return
        }
        // Another tab has a newer write of this row, so this one is not retried.
        if (journalSnapshots[i] && !this._journal.has(key)) return
        hasFailure = true
        const { error, retryable, auth } = failure
        if (auth) sawAuthError = true
        const op = entries[i][1]
        const prevAttempt = this._attemptMap.get(key) ?? 0
        const attempt = prevAttempt + 1
        if (retryable && attempt <= this._maxRetries) {
          this._retryQueue.set(key, { op, attempt })
          this._attemptMap.set(key, attempt)
          logWarn(`Sync failed, will retry (attempt ${attempt}/${this._maxRetries})`, { key })
        } else {
          // Either retries are exhausted, or the server understood the request
          // and refused it (a constraint, an RLS policy, a schema-cache miss) —
          // a class that cannot change answer on replay within this session, so
          // it skips the five identical round-trips and leaves the queue now
          // (LIFT-1321). Both land here because the END STATE is the same.
          //
          // The in-memory op is dropped, but the DURABLE journal entry is
          // deliberately RETAINED (LIFT-1229) so the write replays on the next
          // launch via rehydrate() instead of being lost. Previously the entry
          // was deleted here, leaving
          // reconciliation in the store's _fetchFromSupabase as the only
          // recovery — but that path only re-pushes missing *sets*, so an
          // exhausted exercise-metadata write (rename / tags / gyms / archive /
          // bar + intensity settings) was stranded silently until the user
          // happened to touch that exercise again. Keeping the journal entry
          // recovers every journaled table uniformly. Replay is idempotent
          // (upsert/update only), so a write the server already holds is a
          // harmless no-op next launch.
          //
          // A distinct `event` marker (vs a bare logError) makes each terminal
          // outcome measurable pre-GA, separate from generic sync errors —
          // 'retry_exhausted' (transient, gave up) and 'permanent_failure' (the
          // server refused) have different fixes and must not blur together.
          // `journalRetained` is false only for descriptor-less (in-memory-only)
          // writes, which have no durable record to keep.
          //
          // A permanent failure also clears its attempt counter: the op is
          // leaving the queue the same way a success does, and leaving a partial
          // count behind would shorten the retry budget of the NEXT, possibly
          // transient, failure on the same key.
          if (!retryable) {
            this._attemptMap.delete(key)
            // Bar this key from in-session journal replay (LIFT-1322) — see
            // `_permanentFailures`. The durable entry is still retained for the
            // next launch, which is the recovery window that can actually
            // change the answer (a migration lands, an RLS policy is fixed).
            this._permanentFailures.add(key)
          }
          logError(error, {
            source: 'SyncQueue',
            event: retryable ? 'retry_exhausted' : 'permanent_failure',
            key,
            attempts: attempt,
            journalRetained: this._journal.has(key),
          })
        }
      })
      // An expired/stale token surfaces identically across every queued write.
      // Refresh the session ONCE (single-flight) so the scheduled retry runs
      // with a fresh token instead of burning all five retries on a dead one
      // (LIFT-784). If auth-js refuses the refresh, sessionHealth flips
      // authNeedsReauth and the UI prompts a re-sign-in; a refresh that only
      // failed for the network leaves the session alone (LIFT-1549).
      if (sawAuthError) void ensureFreshSession()
      if (journalChanged) this._persistJournal()
      if (this._retryQueue.size > 0) this._scheduleRetry()
      // A batch that failed while the browser reports no connectivity is not a
      // sync *error*, it is the ordinary offline state — and the local-first
      // store has already saved the write. Reporting 'error' would contradict
      // the connectivity App.vue independently tracks (its `offline` listener
      // sets this same ref) and swap "Offline — changes saved locally" for
      // "Sync failed" on every set logged in a dead-spot gym. Before LIFT-1321
      // this never came up: an offline write resolved as a *success*, so the
      // flush overwrote 'offline' with 'synced' instead.
      // Still reachable with the LIFT-1322 park in place: the flush starts while
      // the browser reports connectivity and the link drops mid-batch.
      const newStatus: 'synced' | 'error' | 'offline' =
        !hasFailure ? 'synced' : isOffline() ? 'offline' : 'error'
      syncStatus.value = newStatus
      broadcastSyncStatus(newStatus)
    } finally {
      this._flushing = false
      this._inFlightKeys.clear()
      this._publishStats()
      if (this._queue.size > 0) this._scheduleFlush()
    }
  }

  /** Number of pending (unflushed) operations. */
  get pending(): number {
    return this._queue.size + this._retryQueue.size + _deferredOps.size
  }

  /** Cancel all pending operations without executing them, and forget them. */
  clear(): void {
    this._stop()
    this._journalSets.clear()
    this._journalDone.clear()
    // Written even when nothing is in memory: a session that ended before
    // rehydrate() ran (one still awaiting its refresh, LIFT-1545) has its
    // journal on disk only, and that copy is what this has to remove.
    backupToIDB(JOURNAL_KEY, serializeJournal([]))
  }

  /**
   * Stop sending, and leave every unsent write in the journal on disk (#1557).
   * For a session that ended without the user asking: the next `rehydrate()`,
   * once they are signed in again, picks the writes up from there.
   */
  suspend(): void {
    this._persistJournal()
    this._stop()
  }

  /** Whether any write, from this tab or another, has not reached the server. */
  async hasUnsentWrites(): Promise<boolean> {
    if (this.pending > 0 || this._journal.size > 0) return true
    return readJournal(await restoreFromIDB(JOURNAL_KEY)).entries.length > 0
  }

  private _stop(): void {
    this._session++
    if (this._timer) {
      clearTimeout(this._timer)
      this._timer = null
    }
    if (this._retryTimer) {
      clearTimeout(this._retryTimer)
      this._retryTimer = null
    }
    this._disarmOnlineResume()
    this._queue.clear()
    this._retryQueue.clear()
    this._attemptMap.clear()
    this._permanentFailures.clear()
    this._inFlightKeys.clear()
    _deferredOps.clear()
    this._journal.clear()
    this._publishStats()
  }

  /**
   * Replay journaled operations after an app reload (LIFT-706).
   *
   * Reads the durable journal from IndexedDB and re-enqueues each entry by
   * rebuilding its op from the serializable descriptor. Deletes are routed back
   * through enqueueDelete so the circuit breaker still sees them. Safe to call
   * once on startup; a no-op when Supabase is unavailable or the journal is
   * empty. Replay is idempotent (upsert/update only), so re-running a write the
   * server already has does no harm.
   */
  async rehydrate(): Promise<void> {
    if (!supabase || isPreviewMode.value) return
    let raw: string | null
    try {
      raw = await restoreFromIDB(JOURNAL_KEY)
    } catch {
      return
    }
    const { version, entries } = readJournal(raw)
    // A journal stamped with a different schema generation may reference columns
    // or a key/match shape a migration has since changed — discard it wholesale
    // rather than replay stale rows into silent server failures (LIFT-1132), and
    // wipe the durable record so it isn't re-read on the next launch.
    if (version !== JOURNAL_SCHEMA_VERSION) {
      logWarn('Discarding sync journal written under a mismatched schema version', {
        journalVersion: version,
        currentVersion: JOURNAL_SCHEMA_VERSION,
      })
      backupToIDB(JOURNAL_KEY, serializeJournal([]))
      return
    }
    for (const entry of entries) {
      // Drop any journaled entry whose descriptor falls outside the replay
      // allowlist (LIFT-785) — the journal is user-writable IndexedDB, so a
      // tampered or corrupted entry must never be rebuilt into a query.
      if (!isReplayableDescriptor(entry.descriptor)) {
        logWarn('Dropping journaled descriptor outside the replay allowlist', {
          key: entry.key,
          op: (entry.descriptor as { op?: unknown }).op,
          table: (entry.descriptor as { table?: unknown }).table,
        })
        continue
      }
      const { key, descriptor, isDelete } = entry
      // Don't clobber a newer in-session write: if the user acted on this key
      // while the (async) journal read was in flight, the live queue/retry entry
      // is fresher than the persisted snapshot and must win.
      if (this._queue.has(key) || this._retryQueue.has(key)) continue
      if (isDelete) {
        this.enqueueDelete(key, () => executeDescriptor(descriptor), descriptor)
      } else {
        this.enqueue(key, () => executeDescriptor(descriptor), descriptor)
      }
    }
  }

  /**
   * Re-arm journaled writes that are stranded in-session (LIFT-1322).
   *
   * A write whose retries are exhausted leaves the in-memory queue but KEEPS its
   * durable journal entry (LIFT-1229) — and until now the only thing that ever
   * read that entry again was `rehydrate()`, called once from
   * `useAuth.initStores`. So the recovery for "the gym had no signal for a
   * minute" was *the next cold start*: `useSyncRecovery`'s `online` trigger
   * flushed a queue that had already been emptied, and the user kept stale
   * server state for the rest of the session — silently, since the local-first
   * UI shows the write as saved either way.
   *
   * This rebuilds the op from the journal for every key that is not already
   * pending, so a reconnect / foreground / session-recovery signal pushes the
   * backlog immediately. It reads the IN-MEMORY journal rather than IndexedDB:
   * that map already mirrors the persisted entries (both live writes and
   * whatever `rehydrate()` restored at launch), so replay stays synchronous and
   * can be sequenced ahead of the remote-wins store reads.
   *
   * Returns the number of entries re-armed.
   *
   * `includeRefused` lifts the `_permanentFailures` bar for ONE pass. The bar
   * exists because an ambient reconnect/resume signal can only reproduce a
   * refusal the server already gave, logging a fresh Sentry error each time —
   * but a user tapping "Try again" in the sync sheet (LIFT-1323) is not
   * ambient, happens once per tap, and is the one moment where re-issuing is
   * what they asked for (the LIFT-1169 window, where the client shipped a
   * column ahead of its migration, resolves exactly this way).
   */
  replayJournal(options: { includeRefused?: boolean } = {}): number {
    if (!supabase || isPreviewMode.value) return 0
    // Writes waiting out a backoff go now too. The recovery that calls this
    // flushes and then reads, and a read that lands ahead of them puts the
    // server's older copy back on screen, and into the next settings change.
    let replayed = this._retryNow()
    // Snapshot: enqueue() writes back into _journal as it goes.
    for (const [key, entry] of [...this._journal]) {
      // Anything still pending is fresher than the journal by construction —
      // and re-enqueuing it would reset the attempt count of a live retry.
      // A key whose op is mid-flight sits in none of these three (flush() clears
      // _queue before awaiting), so it can be re-armed here. That is safe rather
      // than merely tolerable: replay is idempotent by construction, and the
      // LIFT-1213 identity guard stops the in-flight op's completion from
      // deleting the journal entry this replay just rewrote.
      if (this._queue.has(key) || this._retryQueue.has(key) || _deferredOps.has(key)) continue
      if (!options.includeRefused && this._permanentFailures.has(key)) continue
      const { descriptor, isDelete } = entry
      // Defense-in-depth: rehydrate() already gates on this, but a descriptor
      // can also reach the journal straight from a producer.
      if (!isReplayableDescriptor(descriptor)) continue
      // A replay is provoked by an external signal that the world changed
      // (connectivity or session came back), which is exactly the condition a
      // fresh backoff ladder is for — one lone attempt would strand the write
      // again on the first blip after reconnect. Scoped deliberately to the
      // replay path: the plain enqueue() budget carry-over is LIFT-1326.
      this._attemptMap.delete(key)
      if (isDelete) {
        this.enqueueDelete(key, () => executeDescriptor(descriptor), descriptor)
      } else {
        this.enqueue(key, () => executeDescriptor(descriptor), descriptor)
      }
      // A delete blocked by an open circuit breaker, or an op pushed past the
      // rate limit, never reaches the queue — count what was actually re-armed.
      if (this._queue.has(key)) replayed++
    }
    return replayed
  }

  /** Number of journaled (durable) pending operations. For tests/telemetry. */
  get journalSize(): number {
    return this._journal.size
  }

  private _scheduleFlush(): void {
    if (this._timer) clearTimeout(this._timer)
    this._timer = setTimeout(() => this.flush(), this._flushDelay)
  }

  private _scheduleRetry(): void {
    if (this._retryTimer) return // already scheduled
    // Exponential backoff based on highest attempt count
    const maxAttempt = Math.max(...[...this._retryQueue.values()].map(r => r.attempt))
    const delay = Math.min(1000 * Math.pow(2, maxAttempt - 1), 60000)
    this._retryTimer = setTimeout(() => {
      this._retryNow()
      this.flush()
    }, delay)
  }

  /** Move writes waiting for a retry back to the queue, keeping their attempt count. */
  private _retryNow(): number {
    if (this._retryTimer) clearTimeout(this._retryTimer)
    this._retryTimer = null
    const waiting = [...this._retryQueue].filter(([key]) => !this._queue.has(key))
    this._retryQueue.clear()
    for (const [key, { op }] of waiting) this._queue.set(key, op)
    return waiting.length
  }
}

/** Reset rate limit state (for testing only). */
export function _resetRateLimit(): void {
  _rateCount = 0
  if (_rateResetTimer) {
    clearTimeout(_rateResetTimer)
    _rateResetTimer = null
  }
  _deferredOps.clear()
}

/** Reset circuit breaker state (for testing only). */
export function _resetCircuitBreaker(): void {
  _deleteTimestamps = []
  _circuitOpenUntil = 0
  _circuitTripCount = 0
}

/** Inspect circuit breaker state (for testing / telemetry only). */
export function _getCircuitBreakerState(): {
  deleteCount: number
  openUntil: number
  tripCount: number
} {
  return {
    deleteCount: _deleteTimestamps.length,
    openUntil: _circuitOpenUntil,
    tripCount: _circuitTripCount,
  }
}

/** Shared sync queue instance used by all stores (1-second debounce). */
export const syncQueue = new SyncQueue(1000)

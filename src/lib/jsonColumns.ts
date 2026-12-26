/**
 * Typed JSON column helpers for Supabase.
 *
 * Replaces the double-cast pattern (`as unknown as Json`) with functions
 * that validate shape on read and produce `Json` on write without unsafe casts.
 * If a column value doesn't match the expected shape, the fallback is returned
 * instead of silently accepting corrupt data.
 */
import type { Json } from './database.types'
import type { StreakHistoryEntry } from './weeklyTarget'
import { logWarn } from './logger'
import { isPlainObject } from './storage'

// ── Write helpers (domain → Json) ─────────────────────────────────

/**
 * Structural proof that a type holds nothing but JSON data: primitives, arrays
 * and plain objects, all the way down. A function, or a class instance whose
 * state lives behind methods (`Date`, `Map`, `Set`), maps to `never` at the
 * offending field and fails to match.
 *
 * `Json` itself can't be used as the constraint: an `interface` gets no
 * implicit index signature, so `FeatureFlags`/`CoachProfile` and friends are
 * not assignable to `{ [key: string]: Json | undefined }` no matter how
 * JSON-safe their contents are. That mismatch is *why* call sites reached for
 * `as unknown as Json`, and the double cast silently accepts a genuinely
 * unserializable value along with the safe ones.
 */
export type JsonSafe<T> =
  T extends string | number | boolean | null | undefined ? T
    : T extends (...args: never[]) => unknown ? never
      : T extends readonly (infer U)[] ? readonly JsonSafe<U>[]
        : T extends object ? { readonly [K in keyof T]: JsonSafe<T[K]> }
          : never

/**
 * Hand a domain object to a `json`/`jsonb` column without an unchecked cast at
 * the call site (LIFT-1493).
 *
 * The one remaining `as unknown as Json` lives here, behind a signature that
 * rejects anything JSON can't represent — so adding a `Date` or a `Map` to a
 * synced payload is a compile error rather than a column that reads back as
 * `{}` on the next device. Deliberately structural rather than a per-payload
 * literal like `streakHistoryToJson`: the preferences payload is defined exactly
 * once in `_buildPayload` (LIFT-1243), and a second enumeration of its fields
 * here would re-arm precisely the drift that consolidation closed.
 */
export function toJsonColumn<T>(value: T & JsonSafe<T>): Json {
  return value as unknown as Json
}

/** Convert StreakHistoryEntry[] to a Json-compatible value. */
export function streakHistoryToJson(history: StreakHistoryEntry[]): Json {
  return history.map(e => ({
    weekStart: e.weekStart,
    streakCount: e.streakCount,
    weeklyTarget: e.weeklyTarget,
  }))
}

// ── Read helpers (Json → domain) ──────────────────────────────────

/** Parse a Json value as StreakHistoryEntry[], skipping invalid entries. */
export function parseStreakHistory(value: Json | undefined, fallback: StreakHistoryEntry[]): StreakHistoryEntry[] {
  if (!Array.isArray(value)) return fallback
  // Empty array is a valid remote state (cleared history) — return it, don't use fallback
  if (value.length === 0) return []
  const result: StreakHistoryEntry[] = []
  for (const item of value) {
    if (!isPlainObject(item)) {
      logWarn('Invalid streak history entry, skipping', { item })
      continue
    }
    const obj: { [key: string]: Json | undefined } = item
    if (typeof obj.weekStart !== 'string') {
      logWarn('Invalid streak history entry (missing weekStart), skipping', { item })
      continue
    }
    result.push({
      weekStart: obj.weekStart,
      streakCount: typeof obj.streakCount === 'number' ? obj.streakCount : 0,
      weeklyTarget: typeof obj.weeklyTarget === 'number' ? obj.weeklyTarget : 3,
    })
  }
  return result.length > 0 ? result : fallback
}

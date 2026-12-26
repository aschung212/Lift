import { fetchAllRows } from './supabasePagination'
import { backupToIDB, restoreFromIDB } from './durableStorage'
import { isPlainObject } from './storage'
import { supabase } from './supabase'
import type { Tables } from './database.types'

/**
 * This device's copy of one server table, kept up to date by reading only the
 * rows that changed.
 *
 * The stores merge against the account's complete set of rows. Reading all of
 * them on every sync grew with the user's history, and it hid deletions: the
 * read left deleted rows out, so a row another device had deleted looked just
 * like one this device had not uploaded yet, and it was uploaded again on every
 * sync, forever (#1591). The mirror keeps the complete picture on the device
 * and asks only for rows whose `updated_at` moved, deleted ones included.
 *
 * It holds the rows as the server sent them and never a local edit, so it can
 * be thrown away at any time. The next read is then a full one.
 */

export type MirroredTable = 'exercises' | 'sets' | 'bodyweight_entries'

/**
 * How far behind the newest row seen each read starts. `updated_at` is set when
 * a transaction begins, so a slow write can appear with a stamp slightly older
 * than one already read.
 */
export const OVERLAP_MS = 2 * 60_000

/**
 * A full read replaces the mirror this often. Rows removed from the database
 * outright, by hand or by a migration, never show up as a change.
 */
export const FULL_READ_EVERY_MS = 7 * 86_400_000

interface MirrorState<Row> {
  userId: string
  /** Newest `updated_at` seen, by the server's clock. Null forces a full read. */
  cursor: string | null
  /** `cursor` when this device first read the table. */
  since: string | null
  fullReadAt: number
  live: Map<string, Row>
  /**
   * Deleted rows by id. True when the deletion happened after this device
   * started keeping track, which is the only kind it may apply to its own data.
   * An older one can date from the April 2026 incident, when a client bug
   * deleted good rows and a device's own copy was the only one left.
   */
  deleted: Map<string, boolean>
}

export interface ServerView<Row> {
  /** Every row the server holds that is not deleted, oldest first. */
  rows: Row[]
  /** True when the server holds the row but it is deleted. */
  isDeleted: (id: string) => boolean
  /** True when the deletion was made elsewhere and this device should follow it. */
  shouldRemove: (id: string) => boolean
}

const time = (stamp: string | null | undefined): number => (stamp ? Date.parse(stamp) : NaN)

function newest(a: string | null, b: string | null | undefined): string | null {
  if (!b || Number.isNaN(time(b))) return a
  return a === null || time(b) > time(a) ? b : a
}

function byCreation(a: { id: string; created_at: string }, b: { id: string; created_at: string }): number {
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1
  return a.id < b.id ? -1 : 1
}

export function createServerMirror<T extends MirroredTable>(table: T) {
  type Row = Tables<T> & { id: string; created_at: string; updated_at: string; deleted_at: string | null }
  type State = MirrorState<Row>
  const storageKey = `server-mirror:${table}`

  let state: State | null = null
  // Rows the user brought back here. The server still calls them deleted until
  // that write lands, and following it would take them away again.
  const restored = new Set<string>()
  let session = 0

  async function load(userId: string): Promise<State | null> {
    if (state) return state.userId === userId ? state : null
    try {
      const raw = await restoreFromIDB(storageKey)
      if (!raw) return null
      const saved: unknown = JSON.parse(raw)
      if (!isPlainObject(saved) || saved.userId !== userId) return null
      if (!Array.isArray(saved.live) || !Array.isArray(saved.deleted)) return null
      return {
        userId,
        cursor: typeof saved.cursor === 'string' ? saved.cursor : null,
        since: typeof saved.since === 'string' ? saved.since : null,
        fullReadAt: typeof saved.fullReadAt === 'number' ? saved.fullReadAt : 0,
        live: new Map((saved.live as Row[]).map(row => [row.id, row])),
        deleted: new Map(saved.deleted as [string, boolean][]),
      }
    } catch {
      return null
    }
  }

  function save(next: State): void {
    backupToIDB(storageKey, JSON.stringify({
      ...next,
      live: [...next.live.values()],
      deleted: [...next.deleted],
    }))
  }

  /**
   * Read what changed and return the complete picture. `view` is null on a
   * failed read, with `error` as the client gave it.
   */
  async function read(userId: string): Promise<{ view: ServerView<Row> | null; error: unknown }> {
    const client = supabase
    if (!client) return { view: null, error: null }
    const startedIn = session
    const known = await load(userId)
    const cursor = known && Date.now() - known.fullReadAt < FULL_READ_EVERY_MS ? known.cursor : null

    // Must be paged (#1152), and the sort must be total. It stays on
    // `created_at` for a partial read too: a row edited between two pages would
    // move under `updated_at` and push another row across the page boundary.
    const { data, error } = await fetchAllRows<Row, unknown>(() => {
      let q = client.from(table as MirroredTable).select('*').eq('user_id', userId)
      if (cursor) q = q.gte('updated_at', new Date(time(cursor) - OVERLAP_MS).toISOString())
      return q.order('created_at').order('id') as never
    })
    if (error || !data) return { view: null, error }
    // Signed out while the request was out: these rows are not to be kept.
    if (session !== startedIn) return { view: null, error: null }

    const next: State = cursor && known
      ? { ...known, live: new Map(known.live), deleted: new Map(known.deleted) }
      : { userId, cursor: null, since: known?.since ?? null, fullReadAt: Date.now(), live: new Map(), deleted: new Map() }

    let changed = !cursor
    for (const row of data) {
      const before = known?.live.get(row.id)
      const newStamp = before?.updated_at !== row.updated_at
      next.cursor = newest(next.cursor, row.updated_at)
      if (row.deleted_at) {
        const follow = known !== null
          && (before !== undefined
            || known.deleted.get(row.id) === true
            || time(row.deleted_at) >= time(known.since))
        if (!known?.deleted.has(row.id) || known.deleted.get(row.id) !== follow) changed = true
        next.live.delete(row.id)
        next.deleted.set(row.id, follow)
      } else {
        if (!before || newStamp) changed = true
        next.deleted.delete(row.id)
        next.live.set(row.id, row)
        restored.delete(row.id)
      }
    }
    next.since ??= next.cursor

    state = next
    if (changed) save(next)

    return {
      error: null,
      view: {
        // A partial read appends, so put late arrivals back in server order.
        rows: [...next.live.values()].sort(byCreation),
        isDeleted: id => next.deleted.has(id) && !restored.has(id),
        shouldRemove: id => next.deleted.get(id) === true && !restored.has(id),
      },
    }
  }

  /** The user undid a delete here: keep these rows until the server agrees. */
  function markRestored(ids: Iterable<string>): void {
    for (const id of ids) restored.add(id)
  }

  /** Sign-out: forget the account's rows, on disk too. */
  function clear(): void {
    session++
    state = null
    restored.clear()
    backupToIDB(storageKey, '')
  }

  return { read, markRestored, clear }
}

/**
 * Shared, configurable Supabase test double (LIFT-1009).
 *
 * Before this existed, every sync test (`supabaseApiError`,
 * `supabaseFetchResilience`, `syncPipelineIntegration`, `syncFuzz`) hand-rolled
 * its own chainable PostgREST fake, each implementing a *different* subset of
 * `select/eq/is/order/single/upsert/update/delete/then`. That is the classic
 * mock-drift red flag for a local-first app whose entire durability story runs
 * through these queries: a real client API change could be reflected in one fake
 * but not another, letting a store pass against a shape production no longer has.
 *
 * `createFakeSupabase({ mode })` is the single source of truth for what the
 * Supabase client contract looks like in tests. It implements the full chain
 * surface the stores actually use in ONE place, with per-test behavior selected
 * by a `mode` option rather than copy-pasted chains:
 *
 *   - `'ok'`           — in-memory tables. Records every call; `seed()` rows, then
 *                        reads/upserts/updates/deletes them like a real backend.
 *                        This is the superset used by the read-path fuzz +
 *                        write-path integration tests.
 *   - `'networkError'` — every query RESOLVES the exact envelope postgrest-js
 *                        produces when `fetch` rejects (LIFT-1321). See below —
 *                        this, not `'reject'`, is what being offline looks like.
 *   - `'reject'`       — every query rejects. A real but much rarer shape (a throw
 *                        from inside the client, `shouldThrowOnError`); stores
 *                        must preserve local data and never throw out of `init()`.
 *   - `'apiError'`     — every query resolves `{ data: null, error }` (a
 *                        non-throwing API/RLS error). Stores must check `.error`
 *                        and bail out.
 *
 * `'networkError'` exists because the obvious simulation is wrong. postgrest-js
 * CATCHES the fetch rejection and resolves `{ error: { message: 'TypeError:
 * Failed to fetch', code: '' }, status: 0 }` — a Supabase mutation essentially
 * never rejects when the device is offline. Every sync test modelled offline as
 * a `Promise.reject`, which is why `SyncQueue` could count real offline writes
 * as successes (clearing retries and deleting the durable journal entry) for
 * months with the suite green: the tests exercised a code path production takes
 * only rarely. Same fake-fidelity trap as the `max_rows` cap below.
 *
 * The set of methods on the builder is asserted against the stores' real usage
 * by `fakeSupabase.contract.test.ts`, so a new query method in a store fails the
 * contract check until the fake grows to match it.
 *
 * The fake also enforces PostgREST's `max_rows` cap on every select (#1152). A
 * test double that returns unlimited rows doesn't just fail to catch a missing
 * `.range()` — it actively certifies the broken read as correct, which is how
 * the unpaged fetch shipped and hid a month of a real user's training history.
 *
 * For the same reason it applies the migrations' literal column DEFAULTs to an
 * INSERT (LIFT-1387). A store that omits a column does NOT leave it absent in
 * production — Postgres fills it in, and the next fetch reads that invented
 * value back as though the user had chosen it. `bar_weight real NOT NULL
 * DEFAULT 45` did exactly that to every kg user, and no test could see it
 * because the fake stored only what the payload contained. The defaults are
 * parsed out of `supabase/migrations` (see `migrationSchema.ts`), so a new
 * `ADD COLUMN ... DEFAULT` starts being modelled here the day it lands.
 *
 * It does NOT move `updated_at` unless asked to. Pass `serverClock` and the
 * fake models the server's last-write-wins clock (LIFT-1523): for every table a
 * migration attaches `update_updated_at_column()` to, a write that lands on an
 * existing row stamps `updated_at` from the clock (the `before update`
 * trigger, which overrides whatever the payload carried), and an INSERT that
 * omits it gets the clock too (its `default now()`). It is opt-in because the
 * default fake never invents a timestamp — doing that globally would rewrite
 * the merge outcome of every sync test written against the old behaviour. A
 * test about a write made on ANOTHER device needs it: without a stamp that
 * moves, a remote edit is indistinguishable from the copy this device already
 * holds, which is exactly how a set edited on one device came to be reverted by
 * the next sync of another with the suite green.
 */

import { SUPABASE_MAX_ROWS } from '../lib/supabasePagination'
import { columnDefaults, hasUpdatedAtTrigger } from './migrationSchema'

/** The method names a store may invoke on a `supabase.from(...)` query chain. */
export const FAKE_SUPABASE_CHAIN_METHODS = [
  'select',
  'upsert',
  'update',
  'delete',
  'eq',
  'is',
  'gte',
  'order',
  'range',
  'single',
  'then',
] as const

export type FakeSupabaseMode = 'ok' | 'reject' | 'apiError' | 'networkError'

export interface FakeSupabaseError {
  message: string
  code?: string
  details?: string
  hint?: string
}

/**
 * The envelope postgrest-js resolves when the underlying `fetch` rejects
 * (verified against @supabase/postgrest-js dist/index.mjs — the `shouldThrowOnError
 * === false` catch branch). `status: 0` and an empty `code` are the two markers
 * that separate "never reached the server" from a real PostgREST rejection.
 */
/**
 * What awaiting a fake query yields. `status` is optional because only the
 * failure modes that carry one bother to set it — the real client always sends
 * it, but the `'ok'` path's consumers only ever read `data` / `error`.
 */
export interface FakeSupabaseResult {
  data: unknown
  error: FakeSupabaseError | null
  count?: number | null
  status?: number
  statusText?: string
}

export const FAKE_NETWORK_ERROR_RESULT = {
  data: null,
  error: {
    message: 'TypeError: Failed to fetch',
    details: 'TypeError: Failed to fetch',
    hint: '',
    code: '',
  },
  count: null,
  status: 0,
  statusText: '',
} as const

export interface FakeSupabaseOptions {
  /** Selects per-query behavior. Defaults to `'ok'`. */
  mode?: FakeSupabaseMode
  /** Error object returned in `'apiError'` mode (defaults to an RLS 42501 denial). */
  error?: FakeSupabaseError
  /** Error thrown in `'reject'` mode (defaults to a network failure). */
  rejectionError?: Error
  /**
   * Rows a single response may return, mirroring PostgREST's `max_rows`
   * (#1152). Defaults to the real cap so a store that reads a collection
   * without paging truncates here exactly as it does in production.
   *
   * This is the whole reason the row-cap bug shipped: the fake used to return
   * every matching row regardless of any cap, so an unpaged `.select()` looked
   * complete under test and lost a month of a real user's history in prod.
   */
  maxRows?: number
  /**
   * The server's `now()`, as an ISO string. When given, writes to a table with
   * an `update_updated_at_column()` trigger stamp `updated_at` from it the way
   * Postgres would (see the module header). Omit it to keep `updated_at`
   * exactly as payloads and seeds leave it.
   */
  serverClock?: () => string
}

interface Row {
  id: string
  [k: string]: unknown
}

type Op = 'select' | 'delete' | 'upsert' | 'update'

interface RecordedCall {
  op: Op
  table: string
  filters: Record<string, unknown>
  data?: unknown
  /** The `.range(from, to)` window, when the query asked for one (#1152). */
  range?: { from: number; to: number }
}

/**
 * The options postgrest-js's `select(columns, options)` takes. `count` asks for
 * the number of matching rows beside the data, and `head` drops the data.
 */
interface SelectOptions {
  count?: 'exact' | 'planned' | 'estimated'
  head?: boolean
}

/** Sentinel wrapping a `.is(col, val)` filter so it can match NULL-or-missing. */
interface IsFilter {
  __is: unknown
}

/** Sentinel wrapping a `.gte(col, val)` filter on a timestamp column. */
interface GteFilter {
  __gte: string
}

function isGteFilter(v: unknown): v is GteFilter {
  return v !== null && typeof v === 'object' && '__gte' in (v as object)
}

function isIsFilter(v: unknown): v is IsFilter {
  return v !== null && typeof v === 'object' && '__is' in (v as object)
}

/**
 * The rows of a MULTI-row upsert as PostgREST writes them (LIFT-1526).
 *
 * postgrest-js sends the union of the rows' keys as the `columns` parameter,
 * and with its default `defaultToNull: true` a row that lacks one of those
 * columns gets NULL there: on an insert it does not fall back to the column's
 * DEFAULT, and on a conflict it overwrites the stored value. (A key present
 * with `undefined` counts as lacking, because `JSON.stringify` drops it while
 * `Object.keys` still lists it.) A single-row upsert sends no `columns`, so an
 * omitted column there keeps its DEFAULT, which is what `_withDefaults` models.
 *
 * Without this, a batch that mixed a row carrying `created_at` (or
 * `input_mode`) with a row omitting it would look fine here, while in
 * production both columns are NOT NULL and the whole request fails.
 */
function asMultiRowUpsert(rows: Row[]): Row[] {
  const columns = new Set(rows.flatMap(row => Object.keys(row)))
  return rows.map(row => {
    const out: Row = { ...row }
    for (const column of columns) {
      if (out[column] === undefined) out[column] = null
    }
    return out
  })
}

const DEFAULT_API_ERROR: FakeSupabaseError = {
  message: 'permission denied for table exercises',
  code: '42501',
}

export class FakeSupabase {
  /** Assignable, so a test can lose the connection and get it back. */
  mode: FakeSupabaseMode
  /** PostgREST row cap applied to every `select` response (#1152). */
  readonly maxRows: number
  private readonly _apiError: FakeSupabaseError
  private readonly _rejectionError: Error
  private readonly _serverClock: (() => string) | undefined

  /** In-memory rows keyed by table name (populated via `seed()`; `'ok'` mode). */
  tables: Record<string, Row[]> = {
    exercises: [],
    sets: [],
    bodyweight_entries: [],
    user_progression: [],
    user_preferences: [],
  }

  /** Every query recorded in call order, across all modes. */
  calls: RecordedCall[] = []

  constructor(options: FakeSupabaseOptions = {}) {
    this.mode = options.mode ?? 'ok'
    this.maxRows = options.maxRows ?? SUPABASE_MAX_ROWS
    this._apiError = options.error ?? DEFAULT_API_ERROR
    this._rejectionError = options.rejectionError ?? new Error('Network request failed')
    this._serverClock = options.serverClock
  }

  reset() {
    this.tables = {
      exercises: [],
      sets: [],
      bodyweight_entries: [],
      user_progression: [],
      user_preferences: [],
    }
    this.calls = []
  }

  seed(table: string, rows: Row[]) {
    this.tables[table] = rows.map(r => ({ ...r }))
  }

  from(table: string) {
    return new FakeBuilder(this, table)
  }

  callsFor(op: Op, table: string) {
    return this.calls.filter(c => c.op === op && c.table === table)
  }

  selectsFor(table: string) {
    return this.callsFor('select', table)
  }

  deletesFor(table: string) {
    return this.callsFor('delete', table)
  }

  upsertsFor(table: string) {
    return this.callsFor('upsert', table)
  }

  updatesFor(table: string) {
    return this.callsFor('update', table)
  }

  /** @internal — records the call and, in `'ok'` mode, mutates/reads the store. */
  _resolve(
    op: Op,
    table: string,
    filters: Record<string, unknown>,
    data: unknown,
    single: boolean,
    range?: { from: number; to: number },
    selectOptions?: SelectOptions,
  ): FakeSupabaseResult {
    this.calls.push({ op, table, filters: { ...filters }, data, range })

    if (this.mode === 'apiError') {
      return { data: null, error: this._apiError }
    }

    // The call IS recorded first: an offline request really is issued, it just
    // never gets an answer. Tests asserting "nothing reached the server" must
    // assert on the server-side effect (`fake.tables`), not the call log.
    if (this.mode === 'networkError') {
      return { ...FAKE_NETWORK_ERROR_RESULT }
    }

    const rows = this._query(op, table, filters, data)
    if (op !== 'select') return { data: single ? (rows[0] ?? null) : rows, error: null }

    // A requested count is every row the filters match, not the page returned:
    // neither `.range()` nor `max_rows` limits it. Without this the count came
    // back undefined, which an emptiness guard such as the account migration's
    // (`count && count > 0`) reads as "no rows", whatever the table held.
    const counted = selectOptions?.count ? { count: rows.length } : {}
    if (selectOptions?.head) return { data: null, error: null, ...counted }

    // PostgREST applies the `.range()` window FIRST, then truncates the result
    // to `max_rows` — so `.range(0, 4999)` still yields at most 1000 rows, and
    // an unranged select yields the first 1000. Emulating that order is what
    // makes an unpaged read fail here the way it fails in production (#1152).
    const windowed = range ? rows.slice(range.from, range.to + 1) : rows
    const capped = windowed.slice(0, this.maxRows)
    // `.single()` on no rows is an error, not an empty answer. The stores read
    // this one as "the account has no row yet" and create it.
    if (single && capped.length === 0) {
      return { data: null, error: { code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object' }, ...counted }
    }
    return { data: single ? (capped[0] ?? null) : capped, error: null, ...counted }
  }

  /** @internal — the throwing branch for `'reject'` mode. */
  get _rejection(): Error {
    return this._rejectionError
  }

  /**
   * A new row with the migrations' literal DEFAULTs filled in for every column
   * the INSERT payload omits — Postgres's own rule. A key present but
   * `undefined` counts as omitted: `JSON.stringify` drops it, so it never
   * reaches PostgREST either.
   *
   * `seed()` deliberately does NOT go through this: seeded rows model rows that
   * already exist server-side in whatever shape the test declares.
   */
  private _withDefaults(table: string, rec: Row): Row {
    const row: Row = { ...rec }
    for (const [column, value] of columnDefaults(table)) {
      if (row[column] === undefined) row[column] = value
    }
    // `updated_at timestamptz not null default now()` — only when the test
    // supplied a clock to read `now()` from (LIFT-1523).
    if (this._stampsUpdatedAt(table) && row.updated_at === undefined) {
      row.updated_at = this._serverClock!()
    }
    return row
  }

  /** Whether writes to `table` move `updated_at` (a clock was given AND the table has the trigger). */
  private _stampsUpdatedAt(table: string): boolean {
    return this._serverClock !== undefined && hasUpdatedAtTrigger(table)
  }

  /** The `before update` trigger: an UPDATE always ends with the server's `now()`. */
  private _triggerStamp(table: string): Partial<Row> {
    return this._stampsUpdatedAt(table) ? { updated_at: this._serverClock!() } : {}
  }

  private _query(op: Op, table: string, filters: Record<string, unknown>, data: unknown): Row[] {
    const rows = this.tables[table] || (this.tables[table] = [])
    const matches = rows.filter(r =>
      Object.entries(filters).every(([k, v]) => {
        if (isIsFilter(v)) {
          const target = v.__is
          if (target === null) return r[k] == null
          return r[k] === target
        }
        // Timestamps compare as instants. A missing one is NULL, which matches nothing.
        if (isGteFilter(v)) return Date.parse(String(r[k])) >= Date.parse(v.__gte)
        return r[k] === v
      }),
    )

    if (op === 'select') return matches
    if (op === 'delete') {
      const ids = new Set(matches.map(r => r.id))
      this.tables[table] = rows.filter(r => !ids.has(r.id))
      return matches
    }
    if (op === 'upsert') {
      const records = Array.isArray(data) ? asMultiRowUpsert(data as Row[]) : [data as Row]
      for (const rec of records) {
        const idx = rows.findIndex(r => r.id === rec.id)
        // ON CONFLICT DO UPDATE only assigns the columns the payload carries, so
        // an omitted column keeps its existing value on an update — but takes
        // its DEFAULT on a fresh insert, which is the half that mattered
        // (LIFT-1387). The conflict path IS an update, so the trigger fires.
        if (idx >= 0) rows[idx] = { ...rows[idx], ...rec, ...this._triggerStamp(table) }
        else rows.push(this._withDefaults(table, rec))
      }
      return records
    }
    if (op === 'update') {
      for (const m of matches) Object.assign(m, data as Row, this._triggerStamp(table))
      return matches
    }
    return []
  }
}

class FakeBuilder implements PromiseLike<FakeSupabaseResult> {
  private _op: Op = 'select'
  private _filters: Record<string, unknown> = {}
  private _data: unknown = null
  private _single = false
  private _range: { from: number; to: number } | undefined
  private _selectOptions: SelectOptions | undefined

  constructor(private _parent: FakeSupabase, private _table: string) {}

  select(_cols?: string, options?: SelectOptions) {
    this._op = 'select'
    this._selectOptions = options
    return this
  }
  delete() { this._op = 'delete'; return this }
  upsert(data: unknown) { this._op = 'upsert'; this._data = data; return this }
  update(data: unknown) { this._op = 'update'; this._data = data; return this }
  eq(col: string, val: unknown) { this._filters[col] = val; return this }
  is(col: string, val: null | boolean) { this._filters[col] = { __is: val }; return this }
  gte(col: string, val: string) { this._filters[col] = { __gte: val }; return this }
  order(_col: string) { return this }
  range(from: number, to: number) { this._range = { from, to }; return this }
  single() { this._single = true; return this }

  then<TResult1 = FakeSupabaseResult, TResult2 = never>(
    onfulfilled?: (v: FakeSupabaseResult) => TResult1 | PromiseLike<TResult1>,
    onrejected?: (reason: unknown) => TResult2 | PromiseLike<TResult2>,
  ): PromiseLike<TResult1 | TResult2> {
    if (this._parent.mode === 'reject') {
      return Promise.reject(this._parent._rejection).then(onfulfilled, onrejected)
    }
    const result = this._parent._resolve(
      this._op, this._table, this._filters, this._data, this._single, this._range, this._selectOptions,
    )
    return Promise.resolve(result).then(onfulfilled, onrejected)
  }
}

/**
 * Build a shared Supabase test double. Pass `{ mode }` to select behavior; the
 * returned instance is what a `vi.mock('.../lib/supabase')` factory should
 * expose as `supabase`.
 */
export function createFakeSupabase(options: FakeSupabaseOptions = {}): FakeSupabase {
  return new FakeSupabase(options)
}

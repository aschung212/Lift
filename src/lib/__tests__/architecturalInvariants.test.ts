/**
 * Consolidated architectural invariant tests.
 *
 * These tests scan source code to enforce structural rules that prevent
 * specific classes of bugs from returning. Each invariant documents the
 * SEV / incident it guards against.
 *
 * Why source scanning instead of runtime tests?
 * - Runtime tests prove behavior for specific inputs; structural tests
 *   prove the *absence* of dangerous patterns across the entire codebase.
 * - The SEV1 on 2026-04-12 passed all behavioral tests because the bug
 *   only triggered on specific data patterns. A structural test would
 *   have caught the anti-pattern before it shipped.
 *
 * Consolidated from: syncQueue.test.ts, syncQueueSafety.test.ts,
 * workout.test.ts, crossTabSyncStructural.test.ts (LIFT-653).
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join, relative, resolve } from 'path'
import { fileURLToPath } from 'url'
import { dirname } from 'path'
import { notNullColumns } from '../../__tests__/migrationSchema'
import { MIN_WEEKLY_TARGET, MAX_WEEKLY_TARGET } from '../xp'

// ── Shared helpers ──────────────────────────────────────────────────

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const STORES_DIR = resolve(__dirname, '../../stores')
const SRC_DIR = resolve(__dirname, '../..')
const MIGRATIONS_DIR = resolve(SRC_DIR, '../supabase/migrations')

/** Returns { path (relative to src/), content } for every non-test .ts/.vue file. */
function getSourceFiles(dir = SRC_DIR, out: { path: string; content: string }[] = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__tests__' || entry.name === 'node_modules') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) getSourceFiles(full, out)
    else if (/\.(ts|vue)$/.test(entry.name)) {
      out.push({ path: relative(SRC_DIR, full), content: readFileSync(full, 'utf-8') })
    }
  }
  return out
}

/**
 * Drop `//`-style and block-comment lines. Comments that explain a banned
 * pattern often quote the banned call, and a guard that flags its own
 * documentation is a guard people delete. Shared by the modal-open and
 * reload-guard invariants.
 */
function stripComments(source: string): string {
  return source
    .split('\n')
    .filter(line => !/^\s*(\/\/|\/\*|\*|<!--)/.test(line))
    .join('\n')
}

/**
 * Forward scan for an opening tag's `>`, starting at its `<`, skipping quoted
 * attribute values so a ternary, a comparison or an arrow function inside an
 * attribute can't end the tag early. Returns -1 if the tag never closes.
 *
 * Shared by the three template scans below (LIFT-1308 switches, LIFT-1305
 * custom buttons, LIFT-1469 filter chips) — they each need "the opening tag
 * this attribute belongs to", and three copies of a parser is three places for
 * one subtle fix to land in only two.
 */
function tagEnd(source: string, from: number): number {
  let quote: string | null = null
  for (let i = from; i < source.length; i++) {
    const c = source[i]
    if (quote) {
      if (c === quote) quote = null
      continue
    }
    if (c === '"' || c === "'") {
      quote = c
      continue
    }
    if (c === '>') return i
  }
  return -1
}

/** Returns absolute paths of all non-test .ts files in src/stores/. */
function getStoreFilePaths(): string[] {
  return readdirSync(STORES_DIR)
    .filter(f => f.endsWith('.ts') && !f.includes('__tests__'))
    .map(f => join(STORES_DIR, f))
}

/** Returns { name, content } for each store file. */
function getStoreFiles(): { name: string; content: string }[] {
  return readdirSync(STORES_DIR)
    .filter(f => f.endsWith('.ts') && !f.includes('__tests__'))
    .map(f => ({
      name: f,
      content: readFileSync(join(STORES_DIR, f), 'utf-8'),
    }))
}

/**
 * Extract a function body from source using brace-counting.
 * Returns the content between the opening and closing braces (exclusive).
 * Throws if the function signature is not found.
 */
function extractFunctionBody(source: string, signature: string): string {
  const fnStart = source.indexOf(signature)
  if (fnStart === -1) {
    throw new Error(`Function signature "${signature}" not found in source`)
  }
  const openBrace = source.indexOf('{', fnStart)
  let depth = 1
  let i = openBrace + 1
  while (i < source.length && depth > 0) {
    if (source[i] === '{') depth++
    else if (source[i] === '}') depth--
    i++
  }
  return source.slice(openBrace + 1, i - 1)
}

/**
 * Scan a source string for all occurrences of `pattern` within a
 * `syncQueue.enqueue(` call, using brace/paren counting to scope
 * the search to the enqueue callback body.
 *
 * Returns a violation message for each match, or an empty array.
 */
function findPatternInsideSyncEnqueue(
  source: string,
  fileName: string,
  pattern: RegExp,
  violationMessage: (line: number, startLine: number) => string,
): string[] {
  const violations: string[] = []
  const lines = source.split('\n')

  let insideSyncEnqueue = false
  let enqueueStartLine = 0
  let parenDepth = 0

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]

    if (line.includes('syncQueue.enqueue')) {
      insideSyncEnqueue = true
      enqueueStartLine = i + 1
      parenDepth = 0
    }

    if (insideSyncEnqueue) {
      for (const ch of line) {
        if (ch === '(') parenDepth++
        if (ch === ')') parenDepth--
      }

      if (pattern.test(line)) {
        violations.push(violationMessage(i + 1, enqueueStartLine))
      }

      if (parenDepth <= 0) {
        insideSyncEnqueue = false
      }
    }
  }

  return violations
}

// ── Invariant 1: Delete routing discipline ──────────────────────────
// Guard: SEV1 2026-04-12 — delete storm destroyed ~40-60% of user data.
// Every Supabase DELETE must go through syncQueue.enqueueDelete (not
// plain enqueue) so the circuit breaker sees it.

describe('Invariant: delete routing discipline (SEV1 2026-04-12 guard)', () => {
  const STORE_FILES = ['workout.ts', 'bodyweight.ts', 'preferences.ts', 'progression.ts']

  it('stores never wrap a .delete() in plain syncQueue.enqueue — must use enqueueDelete', () => {
    for (const file of STORE_FILES) {
      const src = readFileSync(resolve(STORES_DIR, file), 'utf-8')
      // Find every syncQueue.enqueue( and check a window of the following 300 chars
      // for .delete() — if present, it should have been enqueueDelete instead.
      const enqueueRe = /syncQueue\.enqueue\(/g
      let match: RegExpExecArray | null
      while ((match = enqueueRe.exec(src)) !== null) {
        const window = src.slice(match.index, match.index + 300)
        if (/\.delete\s*\(/.test(window)) {
          throw new Error(
            `${file} has syncQueue.enqueue wrapping a .delete() at offset ${match.index}. ` +
            `Use syncQueue.enqueueDelete so the circuit breaker sees it. ` +
            `Context:\n${window.slice(0, 200)}`,
          )
        }
      }
    }
  })

  // Gate 5 invariant: stores do not issue hard DELETEs at all.
  // Every removal must go through UPDATE { deleted_at: ... } so data is
  // recoverable within the grace window before the hard-delete cron runs.
  it('stores never call .delete() on a Supabase query — all removals are soft (Gate 5)', () => {
    for (const file of STORE_FILES) {
      const src = readFileSync(resolve(STORES_DIR, file), 'utf-8')
      // Match any supabase query builder .delete(), allowing whitespace / newlines
      // between .from(...) and .delete(). Non-supabase .delete() (Map/Set) is not
      // matched because the anchor requires .from(...) upstream within 200 chars.
      const re = /\.from\(\s*['"][^'"]+['"]\s*\)[\s\S]{0,200}?\.delete\s*\(/g
      const match = re.exec(src)
      if (match) {
        const offset = match.index
        throw new Error(
          `${file} contains a hard .delete() on a Supabase query at offset ${offset}. ` +
          `Gate 5 requires UPDATE { deleted_at: new Date().toISOString() } for all removals. ` +
          `Context:\n${src.slice(offset, offset + 200)}`,
        )
      }
    }
  })
})

// ── Invariant 2: SyncQueue idempotency ──────────────────────────────
// Guard: SyncQueue retries failed operations with exponential backoff.
// Non-idempotent .insert() retried after server processing creates
// duplicate data. Only .upsert(), .update(), .delete() are safe.

describe('Invariant: syncQueue idempotency (no .insert() in retry path)', () => {
  it('no .insert() calls are routed through syncQueue (non-idempotent, unsafe to retry)', () => {
    const violations: string[] = []

    for (const filePath of getStoreFilePaths()) {
      const content = readFileSync(filePath, 'utf-8')
      const fileName = filePath.split('/').pop()!

      const found = findPatternInsideSyncEnqueue(
        content,
        fileName,
        /\.insert\(/,
        (line, startLine) =>
          `${fileName}:${line} — .insert() inside syncQueue.enqueue (started line ${startLine}). ` +
          `Use .upsert() instead, or call Supabase directly without the queue.`,
      )
      violations.push(...found)
    }

    expect(
      violations,
      'Non-idempotent .insert() calls must not go through syncQueue (retries could create duplicates):\n' +
      violations.join('\n'),
    ).toHaveLength(0)
  })

  it('no fire-and-forget Supabase calls — all mutations must go through syncQueue', () => {
    const violations: string[] = []

    for (const filePath of getStoreFilePaths()) {
      const content = readFileSync(filePath, 'utf-8')
      const lines = content.split('\n')
      const fileName = filePath.split('/').pop()!

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        if (/supabase[!]?\.from\(/.test(line) || /\)\s*\.then\(\s*\)/.test(line)) {
          const window = lines.slice(Math.max(0, i - 2), i + 3).join('\n')
          if (/\.(?:insert|upsert|update|delete)\([\s\S]*?\)[\s\S]*?\.then\(\s*\)/.test(window)) {
            violations.push(
              `${fileName}:${i + 1} — fire-and-forget .then() on Supabase call. ` +
              `Route through syncQueue.enqueue() for retry, rate limiting, and error handling.`,
            )
          }
        }
      }
    }

    expect(
      violations,
      'Fire-and-forget Supabase calls bypass syncQueue error handling and retries:\n' +
      violations.join('\n'),
    ).toHaveLength(0)
  })
})

// ── Invariant 2b: every store write is durable (LIFT-1239) ──────────
// Guard: the IndexedDB write journal (LIFT-706) only engages when a caller
// passes a SyncDescriptor — a descriptor-less enqueue silently keeps the legacy
// in-memory-only behavior, so the write is lost if the app closes before the 1s
// flush and has no durable record to retain when retries are exhausted
// (LIFT-1229). Only workout.ts passed descriptors for a year; bodyweight,
// preferences and progression didn't, and none of those three has a
// reconciliation pass to recover the write later. Nothing failed when a table
// opted out, which is why it went unnoticed — hence a structural guard.

/**
 * Argument count of the call starting at `start` (index of the `(`), counting
 * only commas at the top level of the argument list — commas inside nested
 * calls, object/array literals, and strings belong to an argument, not to the
 * list. Returns 0 for `f()`.
 */
function countCallArgs(source: string, start: number): number {
  let depth = 0
  let args = 1
  let quote: string | null = null
  for (let i = start; i < source.length; i++) {
    const ch = source[i]
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue }
    if (ch === '(' || ch === '{' || ch === '[') depth++
    else if (ch === ')' || ch === '}' || ch === ']') {
      depth--
      if (depth === 0) return source.slice(start + 1, i).trim() === '' ? 0 : args
    } else if (ch === ',' && depth === 1) args++
  }
  throw new Error('Unbalanced call expression while scanning syncQueue arguments')
}

describe('Invariant: store writes carry a durable descriptor (LIFT-1239)', () => {
  /**
   * An enqueue may opt out of the journal only with this marker plus a written
   * justification. One call site carries it: the workout store's bulk upload
   * (LIFT-1526). It builds its rows from the store when it runs, so a journaled
   * snapshot replayed after a relaunch could put back a value edited since,
   * while every row it carries is one the next fetch finds missing from the
   * server and pushes again anyway. An unbounded match is the shape to be
   * suspicious of here: bodyweight's `clearAll`, since removed (LIFT-1527),
   * would have re-wiped another device's entries if replayed.
   */
  const EXEMPT_MARKER = 'durable-journal-exempt'

  /** Every syncQueue.enqueue / enqueueDelete call site under src/stores/. */
  function enqueueCallSites(): { file: string; line: number; args: number; exempt: boolean }[] {
    const sites: { file: string; line: number; args: number; exempt: boolean }[] = []
    for (const { name, content } of getStoreFiles()) {
      const re = /syncQueue\s*\.\s*(enqueue|enqueueDelete)\s*\(/g
      let match: RegExpExecArray | null
      while ((match = re.exec(content)) !== null) {
        const open = match.index + match[0].length - 1
        sites.push({
          file: name,
          line: content.slice(0, match.index).split('\n').length,
          args: countCallArgs(content, open),
          // The marker must be the last comment line before the call, so it
          // can't be inherited from an unrelated block further up.
          exempt: content
            .slice(0, match.index)
            .trimEnd()
            .split('\n')
            .slice(-1)[0]
            .includes(EXEMPT_MARKER),
        })
      }
    }
    return sites
  }

  it('the argument counter handles nested literals, arrows and strings (self-test)', () => {
    const two = "syncQueue.enqueue(`k:${id}`, () => supabase!.from('x').update(v).eq('id', id))"
    expect(countCallArgs(two, two.indexOf('('))).toBe(2)
    const three = "syncQueue.enqueue('k', () => f(a, b), { op: 'update', values: { a: 1 }, match: { b: 2 } })"
    expect(countCallArgs(three, three.indexOf('('))).toBe(3)
    // A comma inside a string literal must not be read as an argument separator.
    const stringy = "syncQueue.enqueue('a,b', op)"
    expect(countCallArgs(stringy, stringy.indexOf('('))).toBe(2)
  })

  it('every store enqueue passes a SyncDescriptor (or is explicitly exempt)', () => {
    const sites = enqueueCallSites()

    // Non-vacuity: all four stores must be reached, or the scan proves nothing.
    expect(sites.length).toBeGreaterThan(5)
    for (const file of ['workout.ts', 'bodyweight.ts', 'preferences.ts', 'progression.ts']) {
      expect(sites.some(s => s.file === file), `${file} has no syncQueue call site`).toBe(true)
    }

    const violations = sites
      .filter(s => s.args < 3 && !s.exempt)
      .map(s =>
        `${s.file}:${s.line} — syncQueue enqueue with ${s.args} arguments and no ` +
        `SyncDescriptor. Without one the write is in-memory only: it is lost if ` +
        `the app closes before the flush, and has no durable record to retain ` +
        `when retries are exhausted. Pass a descriptor, or add a ` +
        `'${EXEMPT_MARKER}' comment above the call with a justification.`,
      )

    expect(violations).toEqual([])
  })
})

// ── Invariant 2c: only the onboarding demo mints sample rows (LIFT-1526) ──
// Guard: `addExercise` and bodyweight's `addEntry` stamp `sample: true` when
// passed `{ sync: false }`, and every push filters a sample row out: it is the
// "onboarding demo, never upload" flag. The CSV import passed `sync: false` to
// defer its writes, one day before #232 gave the option that meaning, and from
// then on every imported history stayed on the importing device with the suite
// green. The parser was tested; the handler never was. A behavioural test only
// covers the caller it drives, so this covers every caller there will ever be.

describe('Invariant: only the onboarding demo mints sample rows (LIFT-1526)', () => {
  const SEEDER = 'views/OnboardingScreen.vue'
  const MINTING_CALL = /\b(addExercise|addEntry)\s*\(/g
  const NO_SYNC = /\bsync\s*:\s*false\b|\bnoSync\b/

  /** The argument text of the call whose `(` is at `open`, nested calls included. */
  function callArguments(source: string, open: number): string {
    let depth = 0
    let quote: string | null = null
    for (let i = open; i < source.length; i++) {
      const ch = source[i]
      if (quote) {
        if (ch === '\\') i++
        else if (ch === quote) quote = null
        continue
      }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue }
      if (ch === '(' || ch === '{' || ch === '[') depth++
      else if ((ch === ')' || ch === '}' || ch === ']') && --depth === 0) return source.slice(open + 1, i)
    }
    return ''
  }

  /** Every `addExercise(…)` / `addEntry(…)` call whose arguments ask for no sync. */
  function sampleMintingCalls(files: { path: string; content: string }[]): string[] {
    const calls: string[] = []
    for (const { path, content } of files) {
      const source = stripComments(content)
      for (const m of source.matchAll(MINTING_CALL)) {
        const args = callArguments(source, (m.index ?? 0) + m[0].length - 1)
        if (NO_SYNC.test(args)) calls.push(`${path}: ${m[1]}(${args.replace(/\s+/g, ' ').trim()})`)
      }
    }
    return calls
  }

  it('finds the demo seeder’s calls and reads past nested calls (non-vacuity)', () => {
    const seeder = getSourceFiles().filter(f => f.path === SEEDER)
    expect(seeder).toHaveLength(1)
    // Two exercise seeds and the bodyweight seed, all through `noSync`.
    expect(sampleMintingCalls(seeder).length).toBeGreaterThanOrEqual(3)
    // The shape the import shipped: a nested call ahead of the option, which a
    // `[^)]*` match would stop inside of and miss.
    const shipped = "store.addExercise(ex.name, ex.tags.slice(0, 2), { sync: false })"
    expect(sampleMintingCalls([{ path: 'x.vue', content: shipped }])).toHaveLength(1)
    // A definition's defaults are not a call that asks for no sync.
    const definition = 'function addExercise(name: string, { sync = true }: { sync?: boolean } = {}) {}'
    expect(sampleMintingCalls([{ path: 'y.ts', content: definition }])).toEqual([])
  })

  it('no other caller passes sync: false to addExercise or addEntry', () => {
    const offenders = sampleMintingCalls(getSourceFiles().filter(f => f.path !== SEEDER))
    expect(
      offenders,
      'Only the "Explore first" demo may create sample rows. `sync: false` on these ' +
        'calls does not mean "upload later": it flags the row as demo data that no ' +
        'push will ever send. Create the rows normally (or through a store action ' +
        'that uploads them, like importHistory).',
    ).toEqual([])
  })
})

// ── Invariant 3: READ path is read-only ─────────────────────────────
// Guard: SEV1 2026-04-12 — _fetchFromSupabase broadcast DELETEs from a
// client-side dedup heuristic. 40-60% of one user's workout data was
// destroyed. Free tier = no PITR = unrecoverable.
//
// Rule: .delete() inside _fetchFromSupabase is ONLY allowed when
// processing tombstones (syncing pending user-initiated deletes).
// Variable names from the original bug (`dupSetIds`, etc.) must not
// reappear.

describe('Invariant: _fetchFromSupabase READ path is read-only (SEV1 2026-04-12 guard)', () => {
  it('workout _fetchFromSupabase: .delete() only allowed in tombstone context', () => {
    const src = readFileSync(resolve(STORES_DIR, 'workout.ts'), 'utf-8')
    const body = extractFunctionBody(src, 'async function _fetchFromSupabase()')

    // Every .delete() must be preceded (within 400 chars) by "tombstone"
    const deletePattern = /\.delete\s*\(/g
    let match: RegExpExecArray | null
    while ((match = deletePattern.exec(body)) !== null) {
      const before = body.slice(Math.max(0, match.index - 400), match.index)
      expect(before).toMatch(/tombstone/i)
    }

    // Guard against the specific variable names from the original bug
    expect(body).not.toMatch(/dupSetIds/)
    expect(body).not.toMatch(/Set was content-deduped out/)
    expect(body).not.toMatch(/Delete the duplicate exercise from Supabase/)
  })

  it('bodyweight _fetchFromSupabase: .delete() only allowed in tombstone context', () => {
    const src = readFileSync(resolve(STORES_DIR, 'bodyweight.ts'), 'utf-8')
    const body = extractFunctionBody(src, 'async _fetchFromSupabase()')

    const deletePattern = /\.delete\s*\(/g
    let match: RegExpExecArray | null
    while ((match = deletePattern.exec(body)) !== null) {
      const before = body.slice(Math.max(0, match.index - 400), match.index)
      expect(before).toMatch(/tombstone/i)
    }

    expect(body).not.toMatch(/dupIds/)
    expect(body).not.toMatch(/Clean up duplicate entries from Supabase/)
  })
})

// ── Invariant 3a: every store read handles failure identically (LIFT-1179) ──
// Guard: the four `_fetchFromSupabase` implementations are four hand-written
// copies of one contract — report, classify, offer auth recovery, clear the
// syncing flag — and they drifted. `preferences` had no auth branch at ALL
// (neither shape), and `workout`/`bodyweight` had one on the resolved-error
// path but not in their `catch`. That was survivable only by accident: all four
// stores fetch together under `Promise.allSettled` (initStores, useSyncRecovery),
// so a token expiry always reached SOME store that raised the refresh, and the
// gap never showed. A store that ever fetches alone — or a fifth store — would
// record `lastSyncError = 'auth'`, light the generic "Sync failed" indicator,
// and never call `ensureFreshSession()`: no token refresh, no `authNeedsReauth`
// banner telling the user to sign in, and no `sessionRecoveryTick` to re-run the
// stale reads.
//
// This is DERIVED from the store sources rather than enumerated, for the same
// reason as the REPLAYABLE_COLUMNS and role="switch" invariants: a hardcoded
// list only ever pins the stores that existed when it was written, which is how
// three of the four drifted past a suite that already covered this function.

describe('Invariant: every store read handles failure identically (LIFT-1179)', () => {
  /**
   * The `_fetchFromSupabase` body from a store source, whichever syntax it uses
   * — `async function _fetchFromSupabase()` in a setup store, `async
   * _fetchFromSupabase()` in an options store. Null when the store has no
   * remote read. Comments are stripped first: several of these bodies *quote*
   * the calls below while explaining them, and a guard that passes off its own
   * documentation proves nothing.
   */
  function extractFetchBody(source: string): string | null {
    const stripped = stripComments(source)
    const signature = /(?:async function|async)\s+_fetchFromSupabase\s*\(\s*\)/.exec(stripped)
    if (!signature) return null
    return extractFunctionBody(stripped, signature[0])
  }

  const count = (body: string, pattern: RegExp): number => (body.match(pattern) ?? []).length

  const stores = getStoreFiles()
    .map(({ name, content }) => ({ name, body: extractFetchBody(content) }))
    .filter((s): s is { name: string; body: string } => s.body !== null)

  it('found every store that reads from Supabase', () => {
    // Non-vacuity: the scan must actually see all four stores. A regex that
    // silently matches nothing would make every assertion below pass.
    expect(stores.map(s => s.name).sort()).toEqual(
      ['bodyweight.ts', 'preferences.ts', 'progression.ts', 'workout.ts'],
    )
  })

  it.each(stores)('$name: every reported failure also offers auth recovery', ({ body }) => {
    const reported = count(body, /\breportFetchError\s*\(/g)
    expect(reported).toBeGreaterThan(0)

    // Equality, not "at least one": a store with two failure branches and one
    // refresh is exactly the shape that shipped. Both the resolved `{ error }`
    // path and the thrown path must route a 401 to a refresh — `isAuthError`
    // normalizes both shapes precisely so neither is a special case.
    expect(count(body, /\bensureFreshSession\s*\(/g)).toBe(reported)
    expect(count(body, /\bisAuthError\s*\(/g)).toBeGreaterThanOrEqual(reported)
  })

  it.each(stores)('$name: every reported failure records a typed lastSyncError', ({ body }) => {
    // `lastSyncError` is what App.vue folds into the sync indicator via
    // `combineSyncStatus`, so a failure branch that reports but doesn't classify
    // is a failure the user is never shown.
    expect(count(body, /\bclassifySyncError\s*\(/g)).toBe(count(body, /\breportFetchError\s*\(/g))
  })

  it.each(stores)('$name: the syncing flag is raised and cleared in a finally', ({ body }) => {
    expect(body).toMatch(/syncing(?:\.value)?\s*=\s*true/)
    // In a `finally`, not on the success path: every failure branch returns
    // early, so a trailing assignment would strand the flag true forever.
    expect(body).toMatch(/finally\s*\{[^}]*syncing(?:\.value)?\s*=\s*false/)
  })
})

// ── Invariant 3b: collection reads must page (#1152) ────────────────
// Guard: PostgREST truncates every response at max_rows (1000) and reports it
// nowhere. An unpaged `.select()` on a collection therefore returns the first
// page and looks successful — which silently hid 454 of a real user's 1454 sets
// and made the app claim they hadn't trained in four weeks.
//
// A read is exempt only when it can't return a collection: `.single()` /
// `.maybeSingle()` (one row by contract) or a `head: true` count probe (no rows
// at all). Everything else must go through `fetchAllRows`.

describe('Invariant: Supabase collection reads are paged (#1152)', () => {
  /** Collection tables — a per-user read of these can exceed max_rows. */
  const COLLECTION_TABLES = ['sets', 'exercises', 'bodyweight_entries']

  it('no store reads a collection table without fetchAllRows', () => {
    const violations: string[] = []

    for (const { name, content } of getStoreFiles()) {
      for (const table of COLLECTION_TABLES) {
        // Find each `.from('<table>')` and inspect the chain that follows it.
        const pattern = new RegExp(`\\.from\\(\\s*['"\`]${table}['"\`]\\s*\\)`, 'g')
        let match: RegExpExecArray | null
        while ((match = pattern.exec(content)) !== null) {
          // The chain runs to the end of the statement; 500 chars covers the
          // longest multi-line query in the stores by a wide margin.
          const chain = content.slice(match.index, match.index + 500)
          const isSelect = /^\s*\.from\([^)]*\)\s*[\s\S]{0,80}?\.select\(/.test(chain)
          if (!isSelect) continue // upsert/update/delete are unaffected by max_rows
          if (/\.(single|maybeSingle)\s*\(/.test(chain.slice(0, 300))) continue
          if (/head:\s*true/.test(chain.slice(0, 300))) continue

          // The read must be wrapped by the paging helper, which appears just
          // before `.from(` on the same expression.
          const before = content.slice(Math.max(0, match.index - 200), match.index)
          if (!/fetchAllRows\s*\(/.test(before)) {
            const line = content.slice(0, match.index).split('\n').length
            violations.push(
              `${name}:${line} — reads the '${table}' collection without ` +
              `fetchAllRows. PostgREST caps the response at max_rows (1000) ` +
              `with no error, so this silently returns a partial collection.`,
            )
          }
        }
      }
    }

    expect(violations).toEqual([])
  })

  it('every paged read carries a total sort order', () => {
    // Pagination is only coherent under a deterministic order. `created_at` is
    // `default now()`, so a CSV import writes many rows with an identical
    // value; without a tiebreaker the database may order ties differently
    // between two page requests, repeating some rows and skipping others.
    const violations: string[] = []

    for (const { name, content } of getStoreFiles()) {
      const pattern = /fetchAllRows\s*\(/g
      let match: RegExpExecArray | null
      while ((match = pattern.exec(content)) !== null) {
        const chain = content.slice(match.index, match.index + 500)
        const orderCount = (chain.match(/\.order\(/g) || []).length
        if (orderCount < 2) {
          const line = content.slice(0, match.index).split('\n').length
          violations.push(
            `${name}:${line} — paged read has ${orderCount} .order() clause(s). ` +
            `A paged read needs a total order (add .order('id') as a tiebreaker).`,
          )
        }
      }
    }

    expect(violations).toEqual([])
  })
})

// ── Invariant 4: Cross-tab sync completeness ────────────────────────
// Guard: if a store has _persist() but doesn't broadcast, cross-tab
// sync silently breaks. This catches missing wiring when new stores
// are added or _persist() is refactored.
//
// Stores broadcast either directly (broadcastStoreUpdate) or by delegating
// the storage plumbing to persistStoreData, which broadcasts internally
// (LIFT-819). Either satisfies the invariant.

describe('Invariant: cross-tab sync completeness', () => {
  it('every store with _persist() must broadcast cross-tab updates', () => {
    const violations: string[] = []

    for (const { name, content } of getStoreFiles()) {
      if (!content.includes('_persist()')) continue

      if (!content.includes('broadcastStoreUpdate') && !content.includes('persistStoreData')) {
        violations.push(
          `${name} — has _persist() but neither calls broadcastStoreUpdate ` +
          `nor delegates to persistStoreData. Cross-tab sync needs one of these. ` +
          `Either call broadcastStoreUpdate('<storeName>') inside _persist(), ` +
          `or route the write through persistStoreData() from '../lib/storePersistence'.`,
        )
      }
    }

    expect(violations).toEqual([])
  })

  it('every store with _persist() must have _reloadFromStorage()', () => {
    const violations: string[] = []

    for (const { name, content } of getStoreFiles()) {
      if (!content.includes('_persist()')) continue

      if (!content.includes('_reloadFromStorage()')) {
        violations.push(
          `${name} — has _persist() but no _reloadFromStorage(). ` +
          `Cross-tab sync needs this to apply changes from other tabs.`,
        )
      }
    }

    expect(violations).toEqual([])
  })
})

// ── Modal background-scroll lock (#830 guard) ───────────────────────

/**
 * `html.modal-open` drives `overflow: hidden` on `.tabContent` — the only
 * iOS-correct way to stop the background scrolling behind a modal
 * (`touch-action: none` on the overlay does nothing in iOS Safari/WKWebView).
 *
 * useModal owns it behind a REFERENCE COUNT, and that ownership has to be
 * exclusive. A component that toggles the class itself only knows about its
 * own modals: when it closes one while another surface still has a modal up,
 * its `toggle(…, false)` strips the class even though the count is > 0. The
 * background then scrolls under a `position: fixed` modal, and the moment the
 * iOS keyboard opens — visual viewport shifts, layout viewport does not —
 * paint desyncs from hit-testing and taps land a row low.
 *
 * A behavioural test only catches this in the exact component it covers.
 * This one catches it anywhere in the codebase, which is what let the
 * WorkoutTracker copy survive: no test mounted two modal-owning components
 * at once.
 */
describe('Invariant: useModal is the only owner of html.modal-open (#830)', () => {
  const OWNER = join('composables', 'useModal.ts')

  it('no component or composable toggles the modal-open class directly', () => {
    const files = getSourceFiles()
    // Non-vacuity: the walker must actually reach the .vue components and the
    // owner itself, or this scan proves nothing.
    expect(files.map(f => f.path)).toContain(OWNER)
    expect(files.filter(f => f.path.endsWith('.vue')).length).toBeGreaterThan(20)

    const violations = files
      .filter(f => f.path !== OWNER)
      .filter(f => /classList\s*\.\s*(add|remove|toggle|replace)\s*\(\s*['"`]modal-open/.test(stripComments(f.content)))
      .map(f =>
        `${f.path} — hand-rolls the background-scroll lock. Use useModal() so ` +
        `the shared reference count decides when the class comes off.`,
      )

    expect(violations).toEqual([])
  })

  it('useModal applies the class from the reference count, not a boolean', () => {
    const owner = readFileSync(join(SRC_DIR, OWNER), 'utf-8')
    expect(owner).toMatch(/classList\.toggle\('modal-open', scrollLockCount > 0\)/)
  })
})

// ── Invariant: one resolution point for the PR baseline (#1272) ──────

/**
 * `preferences.prBaselineDate` is the RAW manual anchor. The baseline PR and XP
 * consumers must use is the mode-resolved one from `usePRBaseline()`, which
 * folds in `strengthBaselineMode` / `recentBaselineWeeks` — the whole reason
 * lifetime and recent collapse to a single `sinceDate` day key instead of two
 * parallel lookups.
 *
 * A consumer that reaches past the composable and reads the store field gets
 * the anchor and silently ignores recent mode. That failure has no visible
 * symptom for a lifetime-mode user (the two values are identical there), so it
 * would ship green and only misbehave for the cutting lifter the feature
 * exists for — the same shape as the WorkoutTracker `modal-open` copy above,
 * which survived for years because no test exercised the divergent case.
 */
describe('Invariant: usePRBaseline is the only reader of the raw PR-baseline anchor (#1272)', () => {
  const OWNERS = [join('composables', 'usePRBaseline.ts'), join('stores', 'preferences.ts')]

  it('no other file reads prBaselineDate off the preferences store', () => {
    const files = getSourceFiles()
    // Non-vacuity: the walker must reach the owners and the PR consumers.
    for (const owner of OWNERS) expect(files.map(f => f.path)).toContain(owner)
    expect(files.map(f => f.path)).toContain(join('components', 'WorkoutTracker.vue'))

    // Matches a member access like `prefs.prBaselineDate` or
    // `usePreferencesStore().prBaselineDate`, capturing the receiver so the two
    // legitimate shapes can be allowed through:
    //   - `props.prBaselineDate` — a child bound to the RESOLVED value by its
    //     host (WorkoutTimeline), which is the intended way to pass it down.
    //   - a bare destructure, `const { prBaselineDate } = usePRBaseline()`,
    //     which has no receiver at all and so never matches.
    const MEMBER_ACCESS = /(\)|[\w$]+)\s*\.\s*prBaselineDate\b/g
    const violations = files
      .filter(f => !OWNERS.includes(f.path))
      .filter(f => {
        const receivers = [...stripComments(f.content).matchAll(MEMBER_ACCESS)].map(m => m[1])
        return receivers.some(r => r !== 'props')
      })
      .map(f =>
        `${f.path} — reads the raw PR-baseline anchor. Use ` +
        `usePRBaseline().prBaselineDate so the strength baseline mode is applied.`,
      )

    expect(violations).toEqual([])

    // Non-vacuity for the matcher itself: it must actually fire on the shape
    // being banned, or the scan above passes for the wrong reason.
    expect([...'const b = prefs.prBaselineDate'.matchAll(MEMBER_ACCESS)].map(m => m[1]))
      .toEqual(['prefs'])
    expect([...'usePreferencesStore().prBaselineDate'.matchAll(MEMBER_ACCESS)].map(m => m[1]))
      .toEqual([')'])
  })

  it('the composable resolves through the shared pure helper', () => {
    const owner = readFileSync(join(SRC_DIR, OWNERS[0]), 'utf-8')
    expect(owner).toMatch(/resolveStrengthBaseline\(/)
    // The raw anchor stays reachable, but only under a name that says so.
    expect(owner).toMatch(/prBaselineAnchor/)
  })
})

// ── Invariant: union-typed preferences are sanitized, never assigned raw ──
// Guard: LIFT-1494. `theme`, `colorMode`, `weightUnit` and `appIcon` were typed
// as bare `string` in the store and re-narrowed by unchecked cast at every
// accessor (`prefs.weightUnit as WeightUnit`), so a corrupt or future-version
// value from the blob flowed through the whole pipeline: an unknown unit
// rendered as the visible unit LABEL while displayWeight quietly did lbs math,
// and an unknown theme id reached `data-theme` with no matching palette.
//
// The narrowing now lives on the state, which means the STORE is the only thing
// standing between a parsed blob and a value the app cannot render. The blob is
// read back through one parser (LIFT-1495) that serves the state factory, the
// cross-tab reload and the Supabase row; the legacy standalone keys are read in
// two more places, and the setters write too — so the rule is that every write
// to one of these fields goes through its sanitizer. TypeScript alone does not
// enforce it: `parsed` is `Record<string, unknown>`, so a future `as ThemeId`
// would compile, and the `Partial<PreferencesState>` overlay takes any
// assignable value.

describe('Invariant: union-typed preferences are assigned through a sanitizer (LIFT-1494)', () => {
  const SOURCE = readFileSync(join(STORES_DIR, 'preferences.ts'), 'utf-8')
  const BODY = stripComments(SOURCE)

  /**
   * The appearance fields, DERIVED from the state factory's declarations rather
   * than listed here: a fifth union-typed setting joins this rule by being
   * declared like its four siblings, which is the whole point — a hardcoded list
   * would only ever pin the fields that existed when it was written.
   */
  const UNION_FIELDS = [...BODY.matchAll(/^\s*(\w+):\s*DEFAULT_[A-Z_]+ as (ThemeId|ColorMode|WeightUnit|AppIconId),/gm)]
    .map(m => ({ field: m[1], union: m[2] }))

  it('found the union-typed appearance fields in the state factory', () => {
    // Non-vacuity: a regex that matched nothing would make every assertion
    // below pass on an empty list.
    expect(UNION_FIELDS.map(f => f.field).sort())
      .toEqual(['appIcon', 'colorMode', 'theme', 'weightUnit'])
    // Each union must have a sanitizer imported to assign through.
    for (const { union } of UNION_FIELDS) {
      expect(BODY).toMatch(new RegExp(`\\bsanitize${union === 'ThemeId' ? 'ThemeId' : union}\\b`))
    }
  })

  it.each(UNION_FIELDS)('$field is only ever assigned a sanitize…() result', ({ field }) => {
    // Every assignment to the field on either an overlay object (`out.x = …`:
    // the shared blob parser, and the state factory's legacy-key fallback) or
    // the store instance (`this.x = …`), EXCEPT the state factory's own literal
    // default — which is the sanitizer's fallback and so legal by construction.
    // `(?<![=!<>])=(?!=)` keeps the comparisons out: `this.theme === DEFAULT_…`
    // guards the legacy-key fallback in bindUser() and is not a write.
    const assignments = [...BODY.matchAll(new RegExp(`(?:this|out)\\.${field}\\s*(?<![=!<>])=(?!=)\\s*([^\\n]+)`, 'g'))]

    // Non-vacuity: the field is written by at least the shared blob parser,
    // which every hydration path reads through (LIFT-1495), and its setter.
    // `appIcon` has no legacy key, so two is its exact count.
    expect(assignments.length).toBeGreaterThanOrEqual(2)

    const raw = assignments
      .map(m => m[1].trim())
      .filter(rhs => !/^sanitize[A-Za-z]+\(/.test(rhs))
    expect(raw).toEqual([])
  })

  it('no consumer re-narrows the store field with a cast', () => {
    // The casts these sanitizers replaced. `useTheme`/`useWeightUnit` were the
    // two that shipped; the rule is that a NEW accessor reads the store's typed
    // field instead of inventing a third copy of the narrowing.
    const violations = getSourceFiles()
      .filter(f => /\bprefs\s*\.\s*(theme|colorMode|weightUnit|appIcon)\s+as\s+\w/.test(stripComments(f.content)))
      .map(f => `${f.path} — casts a preferences appearance field; the store state already carries the union.`)
    expect(violations).toEqual([])

    // Non-vacuity for the matcher: it must fire on the shape being banned.
    expect(/\bprefs\s*\.\s*(theme|colorMode|weightUnit|appIcon)\s+as\s+\w/.test('prefs.weightUnit as WeightUnit'))
      .toBe(true)
  })
})

// ── Invariant: Row-Level Security on every table (LIFT-1130) ─────────
// Guard: tenant isolation depends ENTIRELY on RLS. The anon key ships in
// the client bundle, so anyone can hit PostgREST directly; the client-side
// .eq('user_id', ...) filters are trivially bypassable defense-in-depth,
// not a real boundary. Each table's protection is a single hand-repeated
// `alter table ... enable row level security` line in its migration. A
// future `create table` (or a recreated table) that omits that one line
// would silently expose every user's rows to any authenticated client,
// with no behavioural test failing.
//
// This scans the migrations as text and treats a missing RLS enablement as
// a build-blocking failure. It also asserts every user-scoped table carries
// at least one auth.uid()-scoped policy, so RLS-on-but-unscoped can't slip
// through either.

/** Strip SQL line comments and block comments so commented-out DDL
 *  (documentation) never counts as a real statement. */
function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map(line => line.replace(/--.*$/, ''))
    .join('\n')
}

// Optional `schema.` qualifier (e.g. `public.exercises`) — captured and
// discarded so the bare table name is always group 1. Without this, a
// schema-qualified DDL would capture `public` and hide the real table from
// the RLS check, letting an unprotected table pass silently.
const SCHEMA = '(?:\\w+\\.)?'

/** Every table name introduced by a `create table [if not exists] <name>`. */
function createdTables(sql: string): string[] {
  const re = new RegExp(`create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?["']?${SCHEMA}(\\w+)["']?`, 'gi')
  const names = new Set<string>()
  let m: RegExpExecArray | null
  while ((m = re.exec(sql)) !== null) names.add(m[1].toLowerCase())
  return [...names]
}

/** Every table with an `alter table <name> enable row level security`. */
function rlsEnabledTables(sql: string): Set<string> {
  const re = new RegExp(`alter\\s+table\\s+(?:only\\s+)?["']?${SCHEMA}(\\w+)["']?\\s+enable\\s+row\\s+level\\s+security`, 'gi')
  const names = new Set<string>()
  let m: RegExpExecArray | null
  while ((m = re.exec(sql)) !== null) names.add(m[1].toLowerCase())
  return names
}

/** The definition block for a `create table` — from its opening `(` to the
 *  matching `)` — used to tell whether a table is user-scoped (`user_id`). */
function tableBody(sql: string, table: string): string {
  const re = new RegExp(`create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?["']?${SCHEMA}${table}["']?`, 'i')
  const start = sql.search(re)
  if (start === -1) return ''
  const open = sql.indexOf('(', start)
  if (open === -1) return ''
  let depth = 1
  let i = open + 1
  while (i < sql.length && depth > 0) {
    if (sql[i] === '(') depth++
    else if (sql[i] === ')') depth--
    i++
  }
  return sql.slice(open + 1, i - 1)
}

/** Created tables that never `enable row level security`. */
function tablesMissingRls(sql: string): string[] {
  const enabled = rlsEnabledTables(sql)
  return createdTables(sql).filter(t => !enabled.has(t))
}

/**
 * Each `create policy` statement, mapped to the table it targets.
 *
 * SQL is tokenized on `;` FIRST so every policy is matched in isolation — a
 * lazy `[\s\S]*?` run across the whole file could otherwise stitch two
 * consecutive policies together (`create policy … on A … on B`) and let one
 * table's `auth.uid()` clear another table's unscoped policy.
 */
function policyStatements(sql: string): { table: string; text: string }[] {
  const out: { table: string; text: string }[] = []
  const re = new RegExp(`create\\s+policy\\b[\\s\\S]*?\\bon\\s+["']?${SCHEMA}(\\w+)["']?`, 'i')
  for (const stmt of sql.split(';')) {
    const m = re.exec(stmt)
    if (m) out.push({ table: m[1].toLowerCase(), text: stmt })
  }
  return out
}

/** User-scoped tables (have a `user_id` column) with no auth.uid()-scoped policy. */
function userTablesMissingScopedPolicy(sql: string): string[] {
  const policies = policyStatements(sql)
  const missing: string[] = []
  for (const table of createdTables(sql)) {
    if (!/\buser_id\b/.test(tableBody(sql, table))) continue
    const own = policies.filter(p => p.table === table)
    if (!own.some(p => /auth\.uid\(\)/i.test(p.text))) missing.push(table)
  }
  return missing
}

describe('Invariant: RLS enabled on every Supabase table (LIFT-1130)', () => {
  const migrations = readdirSync(MIGRATIONS_DIR)
    .filter(f => f.endsWith('.sql'))
    .sort()
    .map(f => ({ name: f, content: readFileSync(join(MIGRATIONS_DIR, f), 'utf-8') }))

  const sql = stripSqlComments(migrations.map(m => m.content).join('\n'))

  it('reads the real migrations directory (non-vacuity)', () => {
    // If this ever finds zero migrations the whole suite would pass for the
    // wrong reason — pin the core tables so a broken path can't hide a gap.
    expect(migrations.length).toBeGreaterThan(5)
    expect(createdTables(sql)).toEqual(
      expect.arrayContaining(['exercises', 'sets', 'bodyweight_entries']),
    )
  })

  it('the scan actually flags a table missing RLS / a scoped policy (self-test)', () => {
    // Proves the regexes aren't vacuously passing: a leaky table with a
    // user_id column but no RLS and no policy must be caught by both checks.
    const leaky = `create table leaky (
      id uuid primary key,
      user_id uuid not null references auth.users(id)
    );`
    const bad = stripSqlComments(leaky)
    expect(tablesMissingRls(bad)).toContain('leaky')
    expect(userTablesMissingScopedPolicy(bad)).toContain('leaky')

    // And a well-formed table passes both.
    const good = bad +
      '\nalter table leaky enable row level security;' +
      '\ncreate policy "p" on leaky for select using (auth.uid() = user_id);'
    expect(tablesMissingRls(good)).not.toContain('leaky')
    expect(userTablesMissingScopedPolicy(good)).not.toContain('leaky')

    // Cross-statement stitching guard: a scoped policy on ANOTHER table must
    // not launder an unscoped (or missing) policy on the target table.
    const stitched = bad +
      '\nalter table leaky enable row level security;' +
      '\ncreate policy "safe" on other for select using (auth.uid() = user_id);' +
      '\ncreate policy "leak" on leaky for select using (true);'
    expect(userTablesMissingScopedPolicy(stitched)).toContain('leaky')

    // Schema-qualified DDL (`public.<table>`) must resolve to the bare table
    // name, not the schema — otherwise an unprotected qualified table hides.
    const qualified = stripSqlComments(`create table public.walled (
      id uuid primary key,
      user_id uuid not null
    );`)
    expect(createdTables(qualified)).toContain('walled')
    expect(createdTables(qualified)).not.toContain('public')
    expect(tablesMissingRls(qualified)).toContain('walled')
  })

  it('every created table has RLS enabled in some migration', () => {
    const missing = tablesMissingRls(sql)

    expect(
      missing,
      'These tables are created but never `enable row level security`. ' +
      'The anon key is public, so RLS is the ONLY tenant boundary — a table ' +
      'without it exposes every user\'s rows. Add ' +
      '`alter table <name> enable row level security;` in the same migration:\n' +
      missing.join('\n'),
    ).toEqual([])
  })

  it('every user-scoped table carries at least one auth.uid()-scoped policy', () => {
    // A `user_id` column means rows belong to a user; that table must have at
    // least one policy that scopes access to auth.uid(). (Tables with no
    // user_id — e.g. the day-keyed coach_global_spend, touched only by
    // SECURITY DEFINER functions — are deliberately policy-free and skipped.)
    const violations = userTablesMissingScopedPolicy(sql).map(
      table =>
        `${table} — has a user_id column but no create policy scoped to ` +
        `auth.uid(). RLS with no scoped policy either denies all access or ` +
        `(if a permissive policy exists) leaks across tenants.`,
    )

    expect(violations).toEqual([])
  })
})

// ── Invariant: a client may only execute a definer function that is about itself ──
// Guard: SECURITY DEFINER functions run past row level security, and every
// function in `public` is callable over PostgREST by whoever may execute it.
// Supabase's default privileges grant that to anon and authenticated by name.
// So a definer function is safe to leave client-callable only when it takes its
// user from auth.uid() AND touches no table that clients are kept out of
// entirely (RLS on, no policy at all): such a table is the server's own
// bookkeeping, and a function writing it for a client hands that over.
// Everything else has to be revoked from both roles.

interface DefinerFunction {
  name: string
  body: string
}

/** The SECURITY DEFINER functions left standing once every migration has run. */
function definerFunctions(sql: string): DefinerFunction[] {
  const live = new Map<string, DefinerFunction>()
  const re = new RegExp(
    `drop\\s+function\\s+(?:if\\s+exists\\s+)?${SCHEMA}(\\w+)|` +
    `create\\s+(?:or\\s+replace\\s+)?function\\s+${SCHEMA}(\\w+)([\\s\\S]*?)\\$\\$([\\s\\S]*?)\\$\\$`, 'gi')
  let m: RegExpExecArray | null
  while ((m = re.exec(sql)) !== null) {
    const name = (m[1] ?? m[2]).toLowerCase()
    live.delete(name)
    if (!m[1] && /security\s+definer/i.test(m[3])) live.set(name, { name, body: m[4] })
  }
  return [...live.values()]
}

/** Whether anon or authenticated can still execute `fn`, by its last grant or revoke. */
function isClientExecutable(sql: string, fn: string): boolean {
  const state: Record<string, boolean> = { anon: true, authenticated: true }
  const re = new RegExp(
    `(grant|revoke)\\s+(?:all|execute)\\s+on\\s+function\\s+${SCHEMA}${fn}\\s*\\([^)]*\\)\\s+(?:to|from)\\s+([^;]+);`, 'gi')
  let m: RegExpExecArray | null
  while ((m = re.exec(sql)) !== null) {
    for (const role of m[2].toLowerCase().split(',').map(r => r.trim())) {
      if (role in state) state[role] = m[1].toLowerCase() === 'grant'
    }
  }
  return state.anon || state.authenticated
}

/** Tables with RLS on and no policy, i.e. closed to clients altogether. */
function serverOnlyTables(sql: string): string[] {
  const withPolicy = new Set(policyStatements(sql).map(p => p.table))
  return [...rlsEnabledTables(sql)].filter(t => !withPolicy.has(t))
}

function definerViolations(sql: string): string[] {
  const closed = serverOnlyTables(sql)
  return definerFunctions(sql).filter(fn => isClientExecutable(sql, fn.name)).flatMap((fn) => {
    const touched = closed.filter(t => new RegExp(`\\b${t}\\b`, 'i').test(fn.body))
    return [
      ...(/auth\.uid\(\)/i.test(fn.body) ? [] : [`${fn.name}: client-executable but not scoped to auth.uid()`]),
      ...touched.map(t => `${fn.name}: client-executable but touches ${t}, which clients have no access to`),
    ]
  })
}

describe('Invariant: client-executable SECURITY DEFINER functions stay in their lane', () => {
  const files = readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort()
  const read = (names: string[]) =>
    stripSqlComments(names.map(f => readFileSync(join(MIGRATIONS_DIR, f), 'utf-8')).join('\n'))

  it('holds once every migration has run', () => {
    const sql = read(files)
    expect(definerFunctions(sql).map(f => f.name)).toEqual(
      expect.arrayContaining(['claim_coach_request', 'record_coach_usage', 'delete_user_account']))
    expect(serverOnlyTables(sql)).toContain('coach_global_spend')
    expect(definerViolations(sql)).toEqual([])
  })

  it('flags the coach functions as they stood before they became server-only', () => {
    const before = read(files.filter(f => f < '20261226'))
    expect(definerViolations(before).map(v => v.split(':')[0])).toEqual(['claim_coach_request', 'record_coach_usage'])
  })

  it('flags a revoke that names only public', () => {
    const sql = `create function peek(p uuid) returns void language sql security definer as $$ select 1 $$;
      revoke all on function peek(uuid) from public;`
    expect(definerViolations(sql)).toHaveLength(1)
    expect(definerViolations(sql.replace('from public', 'from public, anon, authenticated'))).toEqual([])
  })

  it('the RLS re-assertion names every table that existed when it was written', () => {
    const file = files.find(f => f.endsWith('_reassert_row_level_security.sql'))!
    const listed = /foreach t in array array\[([\s\S]*?)\]/.exec(read([file]))![1].match(/\w+/g)!
    expect([...listed].sort()).toEqual(createdTables(read(files.filter(f => f < file))).sort())
  })
})

// ── Invariant: account deletion covers every user-scoped table (LIFT-1225) ──
// Guard: deleteAccount()'s table list was written on 2026-04-05 against the
// seven tables that existed then. The AI-Coach migration (2026-06-27) added
// three more — coach_usage, coach_usage_log, coach_consent — carrying the
// record that the user consented to health-data egress plus a per-request
// audit trail, and nothing updated the list. "Delete my data" wiped the device
// and left them on the server: a right-to-deletion (GDPR/CCPA) breach that no
// behavioural test could see, because a hardcoded test only ever pins the
// tables that existed when it was written. Same failure shape as the
// REPLAYABLE_COLUMNS drift (LIFT-1039), so it gets the same treatment —
// coverage is DERIVED from the migrations, not enumerated here.

/** Tables that carry a `user_id` column, i.e. hold rows belonging to a user. */
function userScopedTables(sql: string): string[] {
  return createdTables(sql).filter(t => /\buser_id\b/.test(tableBody(sql, t)))
}

/**
 * Tables a `create or replace function <name>` deletes from.
 *
 * The coach tables have no client DELETE policy by design, so they are removed
 * through a SECURITY DEFINER RPC. Reading the RPC's own body means a coach
 * table added to the schema but forgotten inside `delete_coach_data` is still
 * reported as uncovered.
 *
 * Reads the LAST definition, not the first. Migrations are concatenated in
 * apply order, and extending this RPC means shipping a second
 * `create or replace function` — so the first match is the stale body. Reading
 * it would let a later definition that DROPPED a `delete from` still read as
 * covered, which is the failure this invariant exists to catch.
 */
function tablesDeletedByFunction(sql: string, fn: string): string[] {
  const decl = new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+${SCHEMA}${fn}\\b`, 'gi')
  let start = -1
  let m: RegExpExecArray | null
  while ((m = decl.exec(sql)) !== null) start = m.index
  if (start === -1) return []
  // Body runs to the closing `$$` of the dollar-quoted block.
  const bodyStart = sql.indexOf('$$', start)
  const bodyEnd = bodyStart === -1 ? -1 : sql.indexOf('$$', bodyStart + 2)
  if (bodyEnd === -1) return []
  const body = sql.slice(bodyStart, bodyEnd)
  const re = new RegExp(`delete\\s+from\\s+["']?${SCHEMA}(\\w+)["']?`, 'gi')
  const out = new Set<string>()
  while ((m = re.exec(body)) !== null) out.add(m[1].toLowerCase())
  return [...out]
}

/** Tables removed by an `on delete cascade` FK to one of `covered`. */
function cascadeCoveredTables(sql: string, covered: Set<string>): string[] {
  const out: string[] = []
  for (const table of createdTables(sql)) {
    const body = tableBody(sql, table)
    const re = new RegExp(`references\\s+${SCHEMA}(\\w+)\\s*\\([^)]*\\)\\s*on\\s+delete\\s+cascade`, 'gi')
    let m: RegExpExecArray | null
    while ((m = re.exec(body)) !== null) {
      if (covered.has(m[1].toLowerCase())) { out.push(table); break }
    }
  }
  return out
}

describe('Invariant: account deletion covers every user-scoped table (LIFT-1225)', () => {
  const sql = stripSqlComments(
    readdirSync(MIGRATIONS_DIR)
      .filter(f => f.endsWith('.sql'))
      .sort()
      .map(f => readFileSync(join(MIGRATIONS_DIR, f), 'utf-8'))
      .join('\n'),
  )

  /** The body of deleteAccount() in useAuth.ts, up to its closing brace. */
  function deleteAccountBody(): string {
    const src = readFileSync(resolve(SRC_DIR, 'composables/useAuth.ts'), 'utf-8')
    const start = src.indexOf('async function deleteAccount(')
    expect(start, 'deleteAccount() not found in useAuth.ts — did it move?').toBeGreaterThan(-1)
    const end = src.indexOf('\n}', start)
    return src.slice(start, end)
  }

  /** Every table deleteAccount removes: direct, via an RPC, or via cascade. */
  function coveredTables(body: string): Set<string> {
    const covered = new Set<string>()
    const direct = /\.from\(\s*['"](\w+)['"]\s*\)\s*\.delete\(/g
    let m: RegExpExecArray | null
    while ((m = direct.exec(body)) !== null) covered.add(m[1].toLowerCase())

    const rpc = /\.rpc\(\s*['"](\w+)['"]/g
    while ((m = rpc.exec(body)) !== null) {
      for (const t of tablesDeletedByFunction(sql, m[1])) covered.add(t)
    }

    // Cascades are transitive; iterate to a fixed point so a grandchild table
    // is covered too.
    for (;;) {
      const before = covered.size
      for (const t of cascadeCoveredTables(sql, covered)) covered.add(t)
      if (covered.size === before) return covered
    }
  }

  it('reads the real schema and deleteAccount source (non-vacuity)', () => {
    // A broken path would make every check below pass for the wrong reason.
    expect(userScopedTables(sql)).toEqual(
      expect.arrayContaining(['exercises', 'sets', 'bodyweight_entries', 'coach_consent']),
    )
    expect(deleteAccountBody()).toContain('Promise.allSettled')
  })

  it('the scan resolves RPC and cascade coverage, and flags a gap (self-test)', () => {
    const schema = stripSqlComments(`
      create table parent (id uuid primary key, user_id uuid not null);
      create table child (
        id uuid primary key,
        user_id uuid not null,
        parent_id uuid not null references parent(id) on delete cascade
      );
      create table server_only (user_id uuid primary key);
      create table orphan (user_id uuid primary key);
      create or replace function purge() returns void language plpgsql as $$
      begin
        delete from public.server_only where user_id = v_uid;
      end;
      $$;
    `)
    expect(userScopedTables(schema).sort()).toEqual(['child', 'orphan', 'parent', 'server_only'])
    expect(tablesDeletedByFunction(schema, 'purge')).toEqual(['server_only'])
    expect(cascadeCoveredTables(schema, new Set(['parent']))).toEqual(['child'])
    // `orphan` is deleted by nothing — the shape this invariant exists to catch.
    expect(cascadeCoveredTables(schema, new Set(['parent']))).not.toContain('orphan')

    // A later `create or replace` REPLACES the function. Reading the first
    // definition would report a table the live function no longer deletes.
    const redefined = schema + stripSqlComments(`
      create or replace function purge() returns void language plpgsql as $$
      begin
        delete from public.orphan where user_id = v_uid;
      end;
      $$;
    `)
    expect(tablesDeletedByFunction(redefined, 'purge')).toEqual(['orphan'])
  })

  it('every user-scoped table is deleted by deleteAccount()', () => {
    const covered = coveredTables(deleteAccountBody())
    const missing = userScopedTables(sql).filter(t => !covered.has(t))

    expect(
      missing,
      `These tables hold rows keyed to a user but survive account deletion: ${missing.join(', ')}. ` +
      `"Delete my data" must leave nothing behind. Add the table to deleteAccount() in ` +
      `src/composables/useAuth.ts — directly when the client has a DELETE policy, or via a ` +
      `SECURITY DEFINER RPC when it does not (an RLS-blocked DELETE is NOT an error: it removes ` +
      `zero rows and resolves { error: null }, so it would report success).`,
    ).toEqual([])
  })
})

// ── Invariant: automatic reloads are circuit-broken (#1155) ─────────
// Guard: 2026-08-17 — the installed iOS PWA hit "A problem repeatedly
// occurred" (WebKit's kill screen for an app that fails repeatedly at boot).
// An automatic `location.reload()` whose trigger condition recurs after the
// reload loops the boot forever, with zero telemetry. guardedReload
// (src/lib/reloadGuard.ts) bounds every automatic reload to one per trigger
// per session and reports suppressed repeats to Sentry — but only if new
// reload sites actually route through it. This scan makes that structural.

describe('Invariant: automatic reloads go through guardedReload (#1155)', () => {
  const OWNER = join('lib', 'reloadGuard.ts')

  // USER-initiated reloads are exempt: a human tapping a button is not a
  // loop — the danger is code reloading with no human in the path. Every
  // entry here must be a reload behind an explicit user gesture.
  const USER_INITIATED = new Set([
    // Dev tools (dev-server/e2e builds only, #1425), each behind an explicit tap.
    join('views', 'DevToolsGroup.vue'),
  ])

  const RELOAD_CALL = /\blocation\s*\.\s*reload\s*\(/

  it('no source file calls location.reload() directly except the guard owner', () => {
    const files = getSourceFiles()
    // Non-vacuity: the walker must reach the owner and the known exempt
    // file, or this scan proves nothing.
    expect(files.map(f => f.path)).toContain(OWNER)
    expect(files.map(f => f.path)).toContain(join('views', 'DevToolsGroup.vue'))

    const violations = files
      .filter(f => f.path !== OWNER && !USER_INITIATED.has(f.path))
      .filter(f => RELOAD_CALL.test(stripComments(f.content)))
      .map(f =>
        `${f.path} — calls location.reload() directly. An automatic reload ` +
        `whose trigger recurs is a boot loop; route it through ` +
        `guardedReload('<reason>') from src/lib/reloadGuard.ts. If this is a ` +
        `USER-initiated reload behind an explicit tap, add the file to the ` +
        `USER_INITIATED allowlist with a justification instead.`,
      )

    expect(violations).toEqual([])
  })

  it('the scan actually flags a direct reload and skips commented ones (self-test)', () => {
    expect(RELOAD_CALL.test(stripComments('const a = 1\nwindow.location.reload()'))).toBe(true)
    expect(RELOAD_CALL.test(stripComments('doRefresh()\nlocation.reload()'))).toBe(true)
    expect(RELOAD_CALL.test(stripComments('// window.location.reload()'))).toBe(false)
    expect(RELOAD_CALL.test(stripComments(' * `controllerchange → window.location.reload()`'))).toBe(false)
  })

  it('the exempt call sites are still the dev tools they were vetted as', () => {
    // The allowlist is only sound while its reloads stay behind the dev-only
    // Settings group, and that group is only dev-only while SettingsSheet
    // imports it lazily behind the BUILD flag (#1425) — a hostname test is not
    // a gate: the bundled Capacitor app is served from capacitor://localhost.
    // If either half changes, re-vet every reload in DevToolsGroup.vue before
    // loosening this.
    const settingsSheet = readFileSync(join(SRC_DIR, 'components', 'SettingsSheet.vue'), 'utf-8')
    expect(settingsSheet).toMatch(
      /import\.meta\.env\.DEV[\s\S]{0,200}defineAsyncComponent\(\(\) => import\('\.\.\/views\/DevToolsGroup\.vue'\)\)/,
    )
    expect(stripComments(settingsSheet)).not.toMatch(/location\s*\.\s*hostname/)
  })
})

// ── Invariant: dev-only UI is gated on build mode, never on hostname (#1425) ─
// The Settings dev tools were gated on `window.location.hostname` matching
// localhost / 127. / 192.168. / 10., and the bundled Capacitor app is served
// from capacitor://localhost — so every native install rendered "Seed 80k XP"
// and "Clear All Data" as a normal settings group, in a production bundle,
// and nothing on the web could see it (happy-dom's hostname is localhost too,
// so every SettingsSheet test mounted WITH the tools and none asserted their
// absence). A hostname says where the page came from, not whether a dev
// server is behind it; `import.meta.env.DEV` / VITE_E2E are the only dev
// gates, and prodBundleGuard.test.ts pins the dev chunks out of dist/.

describe('Invariant: no source file reads location.hostname as a dev gate (#1425)', () => {
  // supabase.ts compares the hostname against the production domain to pick
  // the Supabase project for a Vercel preview — a routing decision, not a dev
  // gate — and is the single sanctioned reader.
  const ALLOWED = new Set([join('lib', 'supabase.ts')])
  const HOSTNAME_READ = /\blocation\s*\.\s*hostname\b/

  it('only supabase.ts reads location.hostname', () => {
    const files = getSourceFiles()
    // Non-vacuity: the walker must reach the sanctioned reader and the file
    // that shipped the defect, or this scan proves nothing.
    expect(files.map(f => f.path)).toContain(join('lib', 'supabase.ts'))
    expect(files.map(f => f.path)).toContain(join('components', 'SettingsSheet.vue'))

    const violations = files
      .filter(f => !ALLOWED.has(f.path))
      .filter(f => HOSTNAME_READ.test(stripComments(f.content)))
      .map(f =>
        `${f.path} — reads location.hostname. The bundled Capacitor app is ` +
        `served from capacitor://localhost, so a localhost/LAN test is true on ` +
        `every native install (#1425). Gate dev-only code on ` +
        `import.meta.env.DEV / VITE_E2E, in a separately-chunked component.`,
      )
    expect(violations).toEqual([])
  })

  it('the sanctioned reader still reads it (non-vacuity)', () => {
    const supabase = readFileSync(join(SRC_DIR, 'lib', 'supabase.ts'), 'utf-8')
    expect(HOSTNAME_READ.test(stripComments(supabase))).toBe(true)
  })
})

// ── Invariant: component window/document listeners are lifecycle-scoped ──
//
// LIFT-1240: App.vue registered its `online`/`offline` listeners in the
// `<script setup>` body and never removed them, so every instance left a
// permanent pair of window listeners holding a closure over its reactive
// scope. Dispatching `offline` then ran handlers from already-unmounted
// instances, mutating the module-level `syncStatus` — the cross-test
// state-leak class LIFT-966 is about, and a stale closure surviving HMR in
// dev. Two structural rules make the omission impossible to repeat.

describe('Invariant: component global listeners are lifecycle-scoped (LIFT-1240)', () => {
  const LISTENER = /\b(?:window|document)\s*\.\s*(add|remove)EventListener\(\s*['"]([\w:-]+)['"]/g
  // A call starting at column 0 inside a .vue file is in the `<script setup>`
  // body — i.e. it runs at setup time and is outside any lifecycle hook.
  const TOP_LEVEL_ADD = /^(?:window|document)\s*\.\s*addEventListener\(/m

  function vueFiles() {
    return getSourceFiles().filter(f => f.path.endsWith('.vue'))
  }

  /** Event names passed to add/removeEventListener, split by direction. */
  function listenerEvents(source: string): { added: Set<string>; removed: Set<string> } {
    const added = new Set<string>()
    const removed = new Set<string>()
    for (const [, direction, event] of source.matchAll(LISTENER)) {
      ;(direction === 'add' ? added : removed).add(event)
    }
    return { added, removed }
  }

  it('every window/document listener a component adds is also removed', () => {
    const files = vueFiles()
    // Non-vacuity: the walker must reach the two components that actually
    // register global listeners, or this scan proves nothing.
    expect(files.map(f => f.path)).toContain('App.vue')
    expect(files.map(f => f.path)).toContain(join('components', 'InfoPopover.vue'))

    const violations: string[] = []
    for (const file of files) {
      const { added, removed } = listenerEvents(stripComments(file.content))
      for (const event of added) {
        if (!removed.has(event)) {
          violations.push(
            `${file.path} — adds a '${event}' listener with no matching ` +
            `removeEventListener. A component listener that outlives its ` +
            `instance keeps mutating shared state after unmount (LIFT-1240); ` +
            `pair it with a removal in onUnmounted.`,
          )
        }
      }
    }

    expect(violations).toEqual([])
  })

  it('no component registers a global listener in the setup body', () => {
    const violations = vueFiles()
      .filter(f => TOP_LEVEL_ADD.test(stripComments(f.content)))
      .map(f =>
        `${f.path} — registers a window/document listener at the top level of ` +
        `<script setup>. Register it in onMounted so the paired onUnmounted ` +
        `removal actually covers it (LIFT-1240).`,
      )

    expect(violations).toEqual([])
  })

  it('the scans flag the LIFT-1240 shape and ignore comments (self-test)', () => {
    const leaky = "window.addEventListener('online', onOnline)\nonUnmounted(() => {})"
    expect(TOP_LEVEL_ADD.test(stripComments(leaky))).toBe(true)
    expect([...listenerEvents(stripComments(leaky)).added]).toEqual(['online'])
    expect(listenerEvents(stripComments(leaky)).removed.size).toBe(0)

    const balanced =
      "onMounted(() => {\n  window.addEventListener('online', onOnline)\n})\n" +
      "onUnmounted(() => {\n  window.removeEventListener('online', onOnline)\n})"
    expect(TOP_LEVEL_ADD.test(stripComments(balanced))).toBe(false)
    const events = listenerEvents(stripComments(balanced))
    expect([...events.added]).toEqual([...events.removed])

    // A comment quoting the banned shape must not trip either scan.
    const documented = "// window.addEventListener('online', onOnline)"
    expect(TOP_LEVEL_ADD.test(stripComments(documented))).toBe(false)
    expect(listenerEvents(stripComments(documented)).added.size).toBe(0)
  })
})


// ── Invariant: tests of now-relative windows pin the clock (#1254) ──

describe('Invariant: tests of now-relative windows pin the clock (#1254)', () => {
  /**
   * `calculateBest1RM` is the one windowing helper that reads the clock itself
   * (`Date.now() - windowMonths`) instead of taking a `now` parameter the way
   * `promptArbiter`, `coachHistory` and `useAppReview` do — and `scoreSet`
   * inherits that through it. A test that feeds either one absolute dates is
   * therefore asserting against the calendar rather than the behaviour, and
   * passes only until wall-clock time carries its fixtures past the cutoff.
   *
   * Not hypothetical: `progressionIntegration.test.ts` picked 2026-03-01 as a
   * date "safely inside" a 6-month window, went red five months later, and took
   * `master` — and therefore every open PR — with it (#1254).
   * `setScoring.test.ts` was roughly a month behind it with the same shape.
   *
   * `xp.test.ts` had already found the fix (freeze the clock, then date the
   * fixtures against it) and documented why. The lesson simply had no way to
   * reach the next file that needed it, which is what this scan is for: pinning
   * the clock is cheap, and it is the difference between a test that measures
   * the window and one that measures the day it was written.
   */
  const WINDOW_CONSUMER = /\b(?:calculateBest1RM|scoreSet)\s*\(/
  const PINS_CLOCK = /vi\.setSystemTime\s*\(/

  /** Every `.ts` test file under a `__tests__/` directory, except this one. */
  function getTestFiles(dir = SRC_DIR, out: { path: string; content: string }[] = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) getTestFiles(full, out)
      else if (/\.test\.ts$/.test(entry.name) && full !== __filename) {
        out.push({ path: relative(SRC_DIR, full), content: readFileSync(full, 'utf-8') })
      }
    }
    return out
  }

  it('every test exercising the rolling 1RM window freezes the clock', () => {
    const consumers = getTestFiles().filter(f => WINDOW_CONSUMER.test(stripComments(f.content)))

    // Non-vacuity: the walker must reach the known consumers, or a broken
    // regex/walk would let this pass while scanning nothing.
    expect(consumers.map(f => f.path)).toEqual(
      expect.arrayContaining([
        join('lib', '__tests__', 'setScoring.test.ts'),
        join('lib', '__tests__', 'xp.test.ts'),
        join('__tests__', 'progressionIntegration.test.ts'),
      ]),
    )

    const violations = consumers
      .filter(f => !PINS_CLOCK.test(f.content))
      .map(f =>
        `${f.path} — calls calculateBest1RM/scoreSet without vi.setSystemTime. ` +
        `Their 6-month window is measured from Date.now(), so fixtures with ` +
        `absolute dates age out of it and the file fails on a day nobody ` +
        `touched it (#1254). Freeze the clock and date the fixtures from it.`,
      )

    expect(violations).toEqual([])
  })

  it('the scan flags an unpinned consumer and ignores comments (self-test)', () => {
    const unpinned = "expect(calculateBest1RM(sets)).toBe(263)"
    expect(WINDOW_CONSUMER.test(stripComments(unpinned))).toBe(true)
    expect(PINS_CLOCK.test(unpinned)).toBe(false)

    const pinned = "vi.setSystemTime(NOW)\nexpect(scoreSet({ priorSets })).toBe(1)"
    expect(WINDOW_CONSUMER.test(stripComments(pinned))).toBe(true)
    expect(PINS_CLOCK.test(pinned)).toBe(true)

    // Importing the symbol is not exercising it, and a comment naming it is not
    // either — neither should drag a file into the scan.
    expect(WINDOW_CONSUMER.test(stripComments("import { calculateBest1RM } from '../xp'"))).toBe(false)
    expect(WINDOW_CONSUMER.test(stripComments('// calculateBest1RM(sets) rolls forward'))).toBe(false)
  })
})

describe('Invariant: REPLAYABLE_COLUMNS stays in lockstep with its producers (LIFT-1039)', () => {
  /**
   * The durable journal re-validates every replayed descriptor against
   * REPLAYABLE_COLUMNS because the journal lives in user-writable IndexedDB
   * (LIFT-785). `isAllowedColumnMap` is all-or-nothing — it rejects the WHOLE
   * descriptor if a single key is missing — so one un-allowlisted column
   * silently discards EVERY journaled write for that table on rehydrate(),
   * defeating the durable queue for the exact offline case it exists for.
   *
   * That drift is silent by construction and has now happened three times on
   * `exercises`: `equipment` (#931) and `gyms` (#961), then `plate_count_mode`
   * (LIFT-783), then `notes` (#619) and `bodyweight_loaded` (LIFT-834). Each
   * was added to `_buildExerciseUpsert` as an always-send column without a
   * matching allowlist entry. The behavioural test that shipped with LIFT-1039
   * pinned a hardcoded row literal, so it could only ever prove the columns
   * that existed the day it was written — which is precisely why the next two
   * columns drifted past it. This scan derives the expectation from the
   * producer instead, so a new column fails here the moment it is added.
   */
  const SYNC_QUEUE = readFileSync(join(SRC_DIR, 'lib/syncQueue.ts'), 'utf-8')
  const WORKOUT_STORE = readFileSync(join(STORES_DIR, 'workout.ts'), 'utf-8')

  /** The first balanced `open`…`close` block following `marker` ('' if absent). */
  function blockAfter(source: string, marker: string, open = '{', close = '}'): string {
    const start = source.indexOf(marker)
    if (start === -1) return ''
    const from = source.indexOf(open, start + marker.length)
    if (from === -1) return ''
    let depth = 0
    for (let i = from; i < source.length; i++) {
      if (source[i] === open) depth++
      else if (source[i] === close && --depth === 0) return source.slice(from, i + 1)
    }
    return ''
  }

  /** Column keys in an upsert row literal, including those inside `...(c ? { k: v } : {})`. */
  function columnKeys(literal: string): Set<string> {
    const keys = new Set<string>()
    const re = /(?:^|[{,])\s*([a-z_][a-z0-9_]*)\s*:/gm
    let m: RegExpExecArray | null
    while ((m = re.exec(stripComments(literal))) !== null) keys.add(m[1])
    return keys
  }

  /** Members of `REPLAYABLE_COLUMNS.<table>`. */
  function allowlistFor(table: string): Set<string> {
    const block = blockAfter(SYNC_QUEUE, `${table}: new Set(`, '[', ']')
    const out = new Set<string>()
    for (const q of stripComments(block).match(/'[a-z_][a-z0-9_]*'/g) ?? []) out.add(q.slice(1, -1))
    return out
  }

  const PRODUCERS = [
    { table: 'exercises', marker: 'function _buildExerciseUpsert', source: WORKOUT_STORE },
    { table: 'sets', marker: 'function _buildSetUpsert', source: WORKOUT_STORE },
  ] as const

  it('the extractors find real columns and a real allowlist (non-vacuity)', () => {
    const exercise = columnKeys(blockAfter(WORKOUT_STORE, 'function _buildExerciseUpsert'))
    // Anchors that must exist regardless of how the row is spelled.
    for (const col of ['id', 'user_id', 'name', 'tags', 'plate_count_mode']) {
      expect(exercise.has(col)).toBe(true)
    }
    // A conditional spread column must be seen too, or the scan misses the
    // exact shape most likely to drift.
    expect(exercise.has('input_mode')).toBe(true)
    expect(exercise.size).toBeGreaterThan(10)
    expect(allowlistFor('exercises').size).toBeGreaterThan(10)
    expect(allowlistFor('sets').has('estimated_1rm')).toBe(true)
  })

  it('the scan flags a column the allowlist is missing (self-test)', () => {
    const literal = "{ id: x.id, user_id: u, ...(x.m ? { input_mode: x.m } : {}), notes: x.notes ?? null }"
    const keys = columnKeys(literal)
    expect(keys).toEqual(new Set(['id', 'user_id', 'input_mode', 'notes']))
    // A ternary's own `:` and a `??` default must not be read as column keys.
    expect(keys.has('m')).toBe(false)
    const allowed = new Set(['id', 'user_id', 'input_mode'])
    expect([...keys].filter(k => !allowed.has(k))).toEqual(['notes'])
  })

  it('every column an upsert producer always sends is replayable', () => {
    const violations: string[] = []
    for (const { table, marker, source } of PRODUCERS) {
      const allowed = allowlistFor(table)
      for (const col of columnKeys(blockAfter(source, marker))) {
        if (!allowed.has(col)) violations.push(`${table}.${col} (sent by ${marker})`)
      }
    }
    expect(violations).toEqual([])
  })
})

// ── Invariant: an always-send `?? null` column is nullable in SQL (LIFT-1387) ──

describe('Invariant: every always-send NULL column is nullable in the migrations (LIFT-1387)', () => {
  /**
   * `_buildExerciseUpsert` sends most of its columns unconditionally, using
   * `?? null` to mean "the user cleared this / never set it". That only works
   * if the column can actually hold a NULL — otherwise every exercise write
   * fails with SQLSTATE 23502, and it fails as a RESOLVED `{ error }` rather
   * than a rejection (LIFT-1321), so nothing throws and the local-first UI
   * shows the write as saved.
   *
   * `bar_weight` reached that shape in LIFT-1387: it had to become nullable in
   * the same commit that started sending `null` for it, because its
   * `NOT NULL DEFAULT 45` was what invented a 45 **kg** bar for every kg user
   * in the first place. The two halves are one change, and this is what keeps
   * them one change — a revert of either side alone fails here.
   *
   * The fake Supabase models column DEFAULTs but not NOT NULL constraints
   * (teaching it those would reject half the suite's partial-payload fixtures
   * for unrelated reasons), so a static check is the guard that fits. It is
   * derived from both sources: the payload's `?? null` columns come out of the
   * store, the nullability out of the migration corpus, and neither is listed
   * here.
   */
  const WORKOUT_STORE_SRC = readFileSync(join(STORES_DIR, 'workout.ts'), 'utf-8')

  /**
   * The first balanced `{`…`}` block following `marker` ('' if absent).
   *
   * `at` re-anchors the search inside the marker's region, which is required
   * rather than decorative: `_buildSetUpsert` destructures a typed parameter,
   * so the first `{` after its name opens the PARAMETER TYPE, not the row
   * literal — a scan that took it would quietly cover the wrong block and
   * report clean.
   */
  function bodyAfter(source: string, marker: string, at = '{'): string {
    const start = source.indexOf(marker)
    if (start === -1) return ''
    const anchor = source.indexOf(at, start + marker.length)
    if (anchor === -1) return ''
    const from = source.indexOf('{', anchor)
    if (from === -1) return ''
    let depth = 0
    for (let i = from; i < source.length; i++) {
      if (source[i] === '{') depth++
      else if (source[i] === '}' && --depth === 0) return source.slice(from, i + 1)
    }
    return ''
  }

  /**
   * Columns a producer sends as `col: <expr> ?? null`.
   *
   * Scanned per LINE rather than with one expression spanning the payload:
   * every column in these row literals is its own line, and a line-anchored
   * match can't be thrown off by a comma or brace inside the value expression
   * (`foo: pick(a, b) ?? null`). A guard that silently stops seeing a column is
   * worse than no guard.
   */
  function nullableSendColumns(source: string, marker: string, at?: string): string[] {
    const cols: string[] = []
    for (const line of stripComments(bodyAfter(source, marker, at)).split('\n')) {
      const m = line.match(/^\s*([a-z_][a-z0-9_]*)\s*:.*\?\?\s*null\s*,?\s*$/)
      if (m) cols.push(m[1])
    }
    return cols
  }

  /** Every table→producer pair whose upsert payload the client owns. */
  const PRODUCERS = [
    { table: 'exercises', marker: 'function _buildExerciseUpsert', at: 'return {' },
    { table: 'sets', marker: 'function _buildSetUpsert', at: 'return {' },
  ] as const

  it('the scan reaches each producer’s real row literal (non-vacuity)', () => {
    // Every column the producers send, `?? null` or not — proves `bodyAfter`
    // landed on the row literal rather than on a parameter type or an empty
    // string, for BOTH producers. Without this the sets half would report clean
    // while scanning `{ id: string; date: string; … }`.
    const lines = (marker: string, at: string) =>
      stripComments(bodyAfter(WORKOUT_STORE_SRC, marker, at))
    expect(lines('function _buildExerciseUpsert', 'return {')).toContain('plate_count_mode')
    expect(lines('function _buildSetUpsert', 'return {')).toContain('estimated_1rm')
    // …and specifically NOT the destructured parameter type the naive anchor
    // would have hit, whose declarations are the only `id: string` in scope.
    expect(lines('function _buildSetUpsert', 'return {')).not.toContain('id: string')
    expect(bodyAfter(WORKOUT_STORE_SRC, 'function _buildSetUpsert')).toContain('id: string')
  })

  it('the scan finds the exercise upsert’s NULL-sending columns (non-vacuity)', () => {
    const cols = nullableSendColumns(WORKOUT_STORE_SRC, 'function _buildExerciseUpsert', 'return {')
    // Anchors that must be present however the payload is spelled — if the
    // extractor silently stopped matching, the invariant below would pass by
    // scanning nothing.
    expect(cols).toContain('bar_weight')
    expect(cols).toContain('archived_at')
    expect(cols).toContain('notes')
    expect(cols.length).toBeGreaterThanOrEqual(5)
    // Columns that default to something OTHER than null must not be swept in.
    expect(cols).not.toContain('gyms')
    expect(cols).not.toContain('bodyweight_loaded')
  })

  it('the scan reads nullability out of the migrations (non-vacuity)', () => {
    // `name` is NOT NULL from the initial schema and nothing has relaxed it;
    // `bar_weight` was NOT NULL until LIFT-1387 relaxed it.
    expect(notNullColumns('exercises').has('name')).toBe(true)
    expect(notNullColumns('exercises').has('bar_weight')).toBe(false)
    expect(notNullColumns('sets').has('estimated_1rm')).toBe(true)
  })

  it('no column sent as `?? null` is declared NOT NULL', () => {
    const violations: string[] = []
    for (const { table, marker, at } of PRODUCERS) {
      const notNull = notNullColumns(table)
      for (const col of nullableSendColumns(WORKOUT_STORE_SRC, marker, at)) {
        if (!notNull.has(col)) continue
        violations.push(
          `${marker} sends ${table}.${col} as \`?? null\`, but the migrations ` +
            'declare it NOT NULL. Postgres answers that with SQLSTATE 23502, ' +
            'which postgrest-js RESOLVES as { error } rather than rejecting — ' +
            'so every write through this producer fails silently. Relax the ' +
            'column in a migration in the same commit.',
        )
      }
    }
    expect(violations).toEqual([])
  })
})

// ── Invariant: a migration tolerates an object production may not have (LIFT-1397) ──
//
// Production's schema is NOT the migration history. The early files here were
// reconstructed from hand-run scripts and the remote was baselined against
// them, so `20250401000000_add_updated_at_columns.sql` is recorded as applied
// on prod while `trg_exercises_updated_at` — which it creates — does not exist
// there. LIFT-1387's backfill assumed it did, issued a bare
// `alter table exercises disable trigger trg_exercises_updated_at`, and got
// SQLSTATE 42704.
//
// The blast radius is why this is worth a structural guard. `db push` runs each
// migration in one transaction, so the failure rolled back the WHOLE file:
// `bar_weight` stayed NOT NULL while the shipping client had already begun
// sending `null` for it, and every later schema push queued behind a red job
// that also gates deploy-production, smoke-test-production and notify-deploy
// (LIFT-1169 / LIFT-1167) — so master stops reaching production too. And
// nothing could see it coming — `migrate-db` is master-only and post-merge, and
// the scheduled Integration Tests workflow builds its database FROM these
// files, where the trigger always exists. A static check is the only reader
// that can be told prod might differ.
//
// Scope: statements that fail when an object is ABSENT. The mirror image
// (`create policy` / `create index` failing when one is PRESENT) is deliberately
// not enforced — the corpus carries ~40 of them in files already applied, and
// an applied file's text is inert, so the rule would cost a rewrite of history
// to buy nothing. This covers what a NEW migration is realistically going to
// write, which is a data repair reaching for the same trigger suppression.
describe('Invariant: migrations tolerate an object production may not have (LIFT-1397)', () => {
  const migrationFiles = readdirSync(MIGRATIONS_DIR)
    .filter(f => f.endsWith('.sql'))
    .sort()
    .map(f => ({ name: f, sql: stripSqlComments(readFileSync(join(MIGRATIONS_DIR, f), 'utf-8')) }))

  /**
   * Byte ranges of every `$tag$ … $tag$` body — a plpgsql `DO` block or a
   * function body. Tracked because the guarded form of an absence-intolerant
   * statement is precisely "inside a block that first asks the catalog", so the
   * scan has to know which text is inside one.
   */
  function dollarQuotedRanges(sql: string): [number, number][] {
    const ranges: [number, number][] = []
    const delim = /\$([A-Za-z_][A-Za-z0-9_]*)?\$/g
    let m: RegExpExecArray | null
    while ((m = delim.exec(sql)) !== null) {
      const close = sql.indexOf(m[0], m.index + m[0].length)
      if (close === -1) break // unbalanced — treat the rest as unquoted
      ranges.push([m.index, close + m[0].length])
      delim.lastIndex = close + m[0].length
    }
    return ranges
  }

  /** The `$$…$$` body enclosing `at`, or null when `at` is top-level SQL. */
  function enclosingBody(sql: string, at: number, ranges: [number, number][]): string | null {
    for (const [start, end] of ranges) if (at > start && at < end) return sql.slice(start, end)
    return null
  }

  /**
   * Trigger enable/disable statements that would raise 42704 on a database
   * missing the trigger — i.e. every one NOT inside a block that consults
   * `pg_trigger` first. `create trigger` is a different statement and is not
   * matched.
   */
  function unguardedTriggerToggles(sql: string): string[] {
    const ranges = dollarQuotedRanges(sql)
    const found: string[] = []
    for (const m of sql.matchAll(/\b(?:enable|disable)\s+(?:always\s+|replica\s+)?trigger\b/gi)) {
      const body = enclosingBody(sql, m.index!, ranges)
      if (body && /pg_trigger/i.test(body)) continue
      found.push(m[0].replace(/\s+/g, ' '))
    }
    return found
  }

  /** Object kinds whose DROP raises rather than no-ops when absent. */
  const DROPPABLE =
    'trigger|policy|index|function|procedure|materialized\\s+view|view|table|type|sequence|constraint|extension|schema'

  /** `drop <kind> <name>` statements written without `if exists`. */
  function unguardedDrops(sql: string): string[] {
    const re = new RegExp(`\\bdrop\\s+(?:${DROPPABLE})\\s+(?!if\\s+exists\\b)`, 'gi')
    return [...sql.matchAll(re)].map(m => m[0].replace(/\s+/g, ' ').trim())
  }

  it('the scan reaches the real trigger statements in the corpus (non-vacuity)', () => {
    // The bar_weight backfill is the only file that toggles a trigger. If this
    // stops finding two occurrences, the invariant below has gone vacuous —
    // either the statements moved or the dollar-quote walker mis-parsed and
    // swallowed them.
    const backfill = migrationFiles.find(f => f.name.includes('make_bar_weight_nullable'))
    expect(backfill).toBeDefined()
    const toggles = [...backfill!.sql.matchAll(/\b(?:enable|disable)\s+trigger\b/gi)]
    expect(toggles).toHaveLength(2)
    // …and both are inside a `$$…$$` body, not at the top level where they
    // shipped and broke `migrate-db`.
    const ranges = dollarQuotedRanges(backfill!.sql)
    for (const t of toggles) expect(enclosingBody(backfill!.sql, t.index!, ranges)).not.toBeNull()
  })

  it('the scan flags a bare toggle and clears a guarded one (self-test)', () => {
    expect(unguardedTriggerToggles('alter table t disable trigger trg_x;')).toEqual([
      'disable trigger',
    ])
    // A `$$` block alone is not the guard — asking the catalog is.
    expect(
      unguardedTriggerToggles('do $$ begin alter table t disable trigger trg_x; end $$;'),
    ).toEqual(['disable trigger'])
    expect(
      unguardedTriggerToggles(
        'do $$ begin if exists (select 1 from pg_trigger) then ' +
          'alter table t disable trigger trg_x; end if; end $$;',
      ),
    ).toEqual([])
    // `create trigger` is a different statement with a different failure mode.
    expect(unguardedTriggerToggles('create trigger trg_x before update on t;')).toEqual([])
    expect(unguardedDrops('drop trigger trg_x on t;')).toEqual(['drop trigger'])
    expect(unguardedDrops('drop trigger if exists trg_x on t;')).toEqual([])
    // The corpus's real `drop`s are column-constraint clauses, not object drops.
    expect(unguardedDrops('alter table t alter column c drop default, drop not null;')).toEqual([])
  })

  it('no migration toggles a trigger without checking pg_trigger first', () => {
    const violations = migrationFiles.flatMap(({ name, sql }) =>
      unguardedTriggerToggles(sql).map(
        stmt =>
          `${name}: \`${stmt}\` runs unguarded. Postgres raises SQLSTATE 42704 ` +
          'when the trigger is absent, and production has drifted from this ' +
          'migration history at least once (LIFT-1397) — that aborts the whole ' +
          'transaction, so the rest of the file never applies and every later ' +
          'schema push queues behind a red migrate-db. Wrap it in a `do $$ … $$` ' +
          'block that checks pg_trigger first.',
      ),
    )
    expect(violations).toEqual([])
  })

  it('no migration drops a named object without `if exists`', () => {
    const violations = migrationFiles.flatMap(({ name, sql }) =>
      unguardedDrops(sql).map(
        stmt =>
          `${name}: \`${stmt}…\` assumes the object is there. Add \`if exists\` ` +
          'so a database whose schema drifted from this history (LIFT-1397) ' +
          'does not abort the whole migration.',
      ),
    )
    expect(violations).toEqual([])
  })
})

// ── Invariant: every RPC the client calls exists in a migration (#1299) ──
// Guard: an `.rpc('name')` argument is a plain string, so a rename on either
// side — or a caller added ahead of its migration — typechecks, lints, and
// passes every fake-Supabase test, then fails only against the real database.
// PostgREST answers a missing function with a RESOLVED `{ error: PGRST202 }`,
// never a rejection: the same resolved-vs-rejected trap LIFT-1225 closed for
// deletes.
//
// It bites hardest on the account-deletion path (#1299). `delete_user_account`
// runs LAST, after the per-table deletes have already succeeded, so a
// name/schema mismatch there fails having already destroyed the user's rows.
// LIFT-1169 closed the *ordering* half of this — production now deploys from
// CI behind `migrate-db`, so code can no longer go live ahead of a migration
// that applied late. What that cannot catch is a caller shipped with no
// migration at all, which is broken at every ordering; hence this check, and
// hence the caller and its migration still have to ship in the same commit.
describe('Invariant: client RPC names exist in the migrations (#1299)', () => {
  const migrationSql = stripSqlComments(
    readdirSync(MIGRATIONS_DIR)
      .filter(f => f.endsWith('.sql'))
      .sort()
      .map(f => readFileSync(join(MIGRATIONS_DIR, f), 'utf-8'))
      .join('\n'),
  )

  /** Every function name introduced by a `create [or replace] function <name>(`. */
  function definedFunctions(sql: string): Set<string> {
    const re = /create\s+(?:or\s+replace\s+)?function\s+["']?(?:\w+\.)?(\w+)["']?\s*\(/gi
    const names = new Set<string>()
    let m: RegExpExecArray | null
    while ((m = re.exec(sql)) !== null) names.add(m[1].toLowerCase())
    return names
  }

  /** Every literal name passed to `supabase.rpc('…')` in app source. */
  function calledRpcs(): { name: string; file: string }[] {
    const calls: { name: string; file: string }[] = []
    for (const { path, content } of getSourceFiles()) {
      const re = /\.rpc\(\s*['"]([\w.]+)['"]/g
      let m: RegExpExecArray | null
      while ((m = re.exec(content)) !== null) calls.push({ name: m[1], file: path })
    }
    return calls
  }

  it('the scan finds the migrations and the delete_user_account caller (non-vacuity)', () => {
    // Without this the invariant below would pass for the wrong reason the
    // moment either regex stopped matching (or a path broke).
    expect(definedFunctions(migrationSql).has('delete_user_account')).toBe(true)
    expect(calledRpcs().map(c => c.name)).toContain('delete_user_account')
  })

  it('the scan flags an RPC name with no matching definition (self-test)', () => {
    const defined = definedFunctions('create or replace function real_one() returns void as $$ $$;')
    expect(defined.has('real_one')).toBe(true)
    expect(defined.has('typo_one')).toBe(false)
  })

  it('every RPC the client calls is defined by a migration', () => {
    const defined = definedFunctions(migrationSql)
    const violations = calledRpcs()
      .filter(c => !defined.has(c.name.toLowerCase()))
      .map(
        c =>
          `${c.file} calls supabase.rpc('${c.name}') but no migration defines ` +
          'that function. PostgREST resolves a missing function as ' +
          '{ error: PGRST202 } rather than rejecting, so this fails silently ' +
          'against the real database. Ship the migration in the same commit.',
      )

    expect(violations).toEqual([])
  })
})


// ── Invariant: every role="switch" has a STATIC accessible name ────────
//                                              (LIFT-1308 / LIFT-1497)

describe('Invariant: every role="switch" carries a static accessible name (LIFT-1308 / LIFT-1497)', () => {
  /**
   * A `role="switch"` built from a `<button>` plus a decorative knob `<span>`
   * has NO accessible name — `aria-checked` supplies the state and the role
   * supplies the role, but AT announces only "switch, off" with nothing saying
   * what it does (WCAG 4.1.2, Level A). All three `.iosToggle` switches shipped
   * that way, and `EditExerciseModal` carried two of them in one sheet,
   * announced identically.
   *
   * Derived rather than enumerated, for the same reason the deleteAccount and
   * REPLAYABLE_COLUMNS invariants are: `accessibility.axe.test.ts` scans a
   * hardcoded list of three components, so a switch added to any of the other
   * ~40 is unreachable by it. LIFT-1304 even scoped its own axe scan around
   * this violation rather than failing on it. A source scan covers every
   * switch that exists, including the ones nobody has written a test for.
   *
   * A name may come from the author (`aria-label` / `aria-labelledby`, static
   * or bound) or from the element's contents, which the `switch` role permits
   * — the `.wtWarmupToggle` switches render a visible text span.
   *
   * The name must also be STATIC (LIFT-1497). `aria-checked` already carries
   * the state, so a name that flips with it states the same fact twice and in
   * opposite directions — `aria-checked="true"` beside the name "Disable
   * haptics" — and rewriting the NAME is announced as a different control
   * rather than a state change, so every tap reads back as if focus had moved.
   * LIFT-1308 converted the three `.iosToggle` switches and left every
   * `.glassToggle` row on the old shape, so the file that establishes the rule
   * also broke it nine times; fourteen switches shipped that way in all.
   *
   * axe cannot see this — a switch with a well-formed name is valid markup
   * whatever that name says — and the behavioural tests were part of the
   * problem, since three of them located a toggle BY its state-dependent
   * label, i.e. pinned the defect as the expected shape.
   */
  // Both quote styles: a guard that silently misses a switch is worse than no
  // guard, since it reports green over the exact gap it exists to close.
  const SWITCH_ROLE = /role\s*=\s*["']switch["']/g
  // Leading `\s` or `:` so the shorthand, the `v-bind:` longform and the plain
  // attribute all count — a false failure here reads as a broken rule.
  const NAME_ATTR = /[\s:]aria-label(?:ledby)?\s*=/

  /** Every `role="switch"` element as { tag, inner } — the opening tag's
   *  attribute text, and the element's contents. */
  function switchElements(source: string): { tag: string; inner: string }[] {
    const out: { tag: string; inner: string }[] = []
    for (const m of source.matchAll(SWITCH_ROLE)) {
      const start = source.lastIndexOf('<', m.index)
      if (start === -1) continue
      const end = tagEnd(source, start)
      if (end === -1) continue
      const tag = source.slice(start, end + 1)
      const tagName = /^<([\w-]+)/.exec(tag)?.[1] ?? ''
      const close = source.indexOf('</' + tagName + '>', end)
      out.push({ tag, inner: close === -1 ? '' : source.slice(end + 1, close) })
    }
    return out
  }

  /** Contents with markup removed — `{{ … }}` interpolation counts as text,
   *  an empty decorative `<span>` does not. */
  const hasTextContent = (inner: string) => /\S/.test(inner.replace(/<[^>]*>/g, ''))

  const named = (el: { tag: string; inner: string }) =>
    NAME_ATTR.test(el.tag) || hasTextContent(el.inner)

  /** One attribute off an opening tag, as { value, bound }. Covers the `:x`
   *  shorthand, the `v-bind:x` longform and the plain attribute, in both quote
   *  styles — `bound` is what separates an expression from a literal string. */
  function attrValue(tag: string, attr: string): { value: string; bound: boolean } | null {
    const m = new RegExp(`\\s(:|v-bind:)?${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)
    if (!m) return null
    return { value: m[2] ?? m[3] ?? '', bound: Boolean(m[1]) }
  }

  /** `{{ … }}` bodies only. A literal `?` in static copy ("Delete this set?")
   *  is not a conditional, so the text signal must read expressions, not text. */
  const interpolations = (inner: string) =>
    [...inner.matchAll(/\{\{([\s\S]*?)\}\}/g)].map(m => m[1])

  /** Whitespace-stripped, leading `!` dropped: `:aria-checked="!disabled(s)"`
   *  and a label reading `disabled(s)` express the same dependency. */
  const normalize = (expr: string) => expr.replace(/\s+/g, '').replace(/^!+/, '')

  /** A ternary. String literals are blanked first so a `?` inside copy
   *  ("Notify me?") is not read as one, and `??`/`?.` are excluded on both
   *  sides — a legitimate fallback must not read as a violation. */
  const hasConditional = (expr: string) =>
    /(?<!\?)\?(?![?.])/.test(expr.replace(/'[^']*'|"[^"]*"|`[^`]*`/g, "''").replace(/\s+/g, ''))

  /** The expressions that decide the accessible name. `aria-labelledby` wins
   *  over `aria-label`, and both win over the contents; a STATIC attribute
   *  contributes no expression, which is the whole point of the fix. */
  function nameExpressions(el: { tag: string; inner: string }): string[] {
    const by = attrValue(el.tag, 'aria-labelledby')
    if (by) return by.bound ? [by.value] : []
    const label = attrValue(el.tag, 'aria-label')
    if (label) return label.bound ? [label.value] : []
    return interpolations(el.inner)
  }

  /** Why this switch's name varies, or null. Two signals, because a name can
   *  vary in two ways: it reads the `aria-checked` expression (the shape all
   *  fourteen had), or it is a conditional at all — including the element's
   *  own text when nothing overrides it, which is how `.wtWarmupToggle`
   *  flipped between "Hide warmups" and "Warmups hidden" with no aria-label
   *  anywhere in sight. */
  function varyingName(el: { tag: string; inner: string }): string | null {
    const checked = attrValue(el.tag, 'aria-checked')
    const state = checked?.bound ? normalize(checked.value) : ''
    for (const expr of nameExpressions(el)) {
      if (state && normalize(expr).includes(state)) {
        return `its name reads the aria-checked expression \`${checked!.value}\``
      }
      if (hasConditional(expr)) {
        return `its name is a conditional (\`${expr.trim().slice(0, 60)}\`)`
      }
    }
    return null
  }

  const vueFiles = () => getSourceFiles().filter(f => f.path.endsWith('.vue'))

  it('reads the real components and finds every switch (non-vacuity)', () => {
    const withSwitches = vueFiles().filter(f => switchElements(f.content).length > 0)
    // The two families: `.iosToggle` (LIFT-1308) and `.glassToggle` (already
    // named). If either drops out, the scan below passes vacuously.
    expect(withSwitches.map(f => f.path)).toContain(join('components', 'EditExerciseModal.vue'))
    expect(withSwitches.map(f => f.path)).toContain(join('components', 'SettingsSheet.vue'))
    expect(
      switchElements(vueFiles().find(f => f.path.endsWith('EditExerciseModal.vue'))!.content),
    ).toHaveLength(2)
  })

  it('the scan flags an unnamed switch and accepts each naming route (self-test)', () => {
    const knobOnly =
      '<button class="iosToggle" role="switch" :aria-checked="on">\n' +
      '  <span class="iosToggleKnob"></span>\n</button>'
    expect(named(switchElements(knobOnly)[0])).toBe(false)

    const byLabelledby = knobOnly.replace('role="switch"', 'role="switch" aria-labelledby="x"')
    expect(named(switchElements(byLabelledby)[0])).toBe(true)

    const byBoundLabel = knobOnly.replace(
      'role="switch"',
      'role="switch" :aria-label="on ? \'Disable x\' : \'Enable x\'"',
    )
    expect(named(switchElements(byBoundLabel)[0])).toBe(true)

    const byContent = knobOnly.replace('<span class="iosToggleKnob"></span>', '<span>{{ label }}</span>')
    expect(named(switchElements(byContent)[0])).toBe(true)

    const byLongformBind = knobOnly.replace('role="switch"', 'role="switch" v-bind:aria-label="l"')
    expect(named(switchElements(byLongformBind)[0])).toBe(true)

    // A `>` inside a handler must not end the tag before its name attribute.
    const arrowHandler =
      '<button role="switch" @click="() => toggle()" aria-label="Toggle it">\n' +
      '  <span class="knob"></span>\n</button>'
    expect(named(switchElements(arrowHandler)[0])).toBe(true)

    // A single-quoted role attribute is still a switch, and still scanned.
    expect(switchElements(knobOnly.replace('role="switch"', "role='switch'"))).toHaveLength(1)
  })

  it('no component renders a switch with no accessible name', () => {
    const violations: string[] = []
    for (const file of vueFiles()) {
      for (const el of switchElements(stripComments(file.content))) {
        if (named(el)) continue
        violations.push(
          `${file.path} — a role="switch" with no aria-label/aria-labelledby ` +
          'and no text content announces as "switch, off", with nothing saying ' +
          'what it toggles (WCAG 4.1.2, LIFT-1308). Point aria-labelledby at ' +
          'the visible row label: ' + el.tag.replace(/\s+/g, ' ').slice(0, 90),
        )
      }
    }

    expect(violations).toEqual([])
  })

  it('the scan flags each way a name can vary, and clears the static routes (self-test)', () => {
    const el = (markup: string) => switchElements(markup)[0]

    // (1) The shape all fourteen had: a bound label reading the same value as
    // aria-checked. Both directions of the ternary, and the `!`-negated form
    // RestTimerContent used, are the same dependency.
    const boundLabel = el(
      '<button role="switch" :aria-checked="prefs.experience.haptics"\n' +
      '  :aria-label="prefs.experience.haptics ? \'Disable haptics\' : \'Enable haptics\'">\n' +
      '  <span class="glassToggleThumb"></span>\n</button>',
    )
    expect(varyingName(boundLabel)).toMatch(/reads the aria-checked expression/)

    const negated = el(
      '<button role="switch" :aria-checked="!ctrl.disabledPresets.value.includes(s)"\n' +
      '  :aria-label="ctrl.disabledPresets.value.includes(s) ? \'Enable \' + s : \'Disable \' + s">\n' +
      '  <span class="glassToggleThumb"></span>\n</button>',
    )
    expect(varyingName(negated)).toMatch(/reads the aria-checked expression/)

    // (2) `.wtWarmupToggle`'s shape: no aria-label at all, the name flipping in
    // the element's own text. A signal that only read attributes would miss it.
    const flippingText = el(
      '<button role="switch" :aria-checked="hideWarmups">\n' +
      '  <span>{{ hideWarmups ? \'Warmups hidden\' : \'Hide warmups\' }}</span>\n</button>',
    )
    expect(varyingName(flippingText)).not.toBeNull()

    // A conditional name that happens not to mention the checked expression is
    // still a name that changes.
    const indirect = el(
      '<button role="switch" :aria-checked="isOn" :aria-label="on ? \'a\' : \'b\'">' +
      '<span class="knob"></span></button>',
    )
    expect(varyingName(indirect)).toMatch(/is a conditional/)

    // The three static routes, all of which ship today.
    const byLabelledby = el(
      '<button role="switch" :aria-checked="on" aria-labelledby="settings-haptics-label">' +
      '<span class="glassToggleThumb"></span></button>',
    )
    expect(varyingName(byLabelledby)).toBeNull()

    const byStaticLabel = el(
      '<button role="switch" :aria-checked="draft.competing" aria-label="Toggle competing">' +
      '<span class="glassToggleThumb"></span></button>',
    )
    expect(varyingName(byStaticLabel)).toBeNull()

    const byStaticText = el(
      '<button role="switch" :aria-checked="hideWarmups"><span>Hide warmups</span></button>',
    )
    expect(varyingName(byStaticText)).toBeNull()

    // A per-item id built by concatenation varies by ROW, not by state — the
    // v-for shape SettingsSheet and RestTimerContent both use. Failing it
    // would leave no correct way to label a repeated switch.
    const perRowId = el(
      '<button role="switch" :aria-checked="prefs.features[tab.id]"\n' +
      '  :aria-labelledby="\'settings-feature-\' + tab.id + \'-label\'">' +
      '<span class="glassToggleThumb"></span></button>',
    )
    expect(varyingName(perRowId)).toBeNull()

    // `??` and `?.` are not conditionals over state.
    const nullish = el(
      '<button role="switch" :aria-checked="on" :aria-label="label ?? gym?.name">' +
      '<span class="knob"></span></button>',
    )
    expect(varyingName(nullish)).toBeNull()

    // A literal `?` in static copy is text, not an expression.
    const questionCopy = el('<button role="switch" :aria-checked="on"><span>Notify me?</span></button>')
    expect(varyingName(questionCopy)).toBeNull()

    // aria-labelledby wins the accessible name, so a stale bound aria-label
    // beside it does not make the announced name vary.
    const labelledbyWins = el(
      '<button role="switch" :aria-checked="on" aria-labelledby="row-label"\n' +
      '  :aria-label="on ? \'Disable x\' : \'Enable x\'"><span class="knob"></span></button>',
    )
    expect(varyingName(labelledbyWins)).toBeNull()
  })

  it('no component renders a switch whose accessible name changes with its state', () => {
    const violations: string[] = []
    for (const file of vueFiles()) {
      for (const el of switchElements(stripComments(file.content))) {
        const why = varyingName(el)
        if (!why) continue
        violations.push(
          `${file.path} — ${why}. A switch's name says what it toggles and ` +
          '`aria-checked` says whether it is on; a name that flips is ' +
          'announced as a different control on every tap (LIFT-1497). Point ' +
          'aria-labelledby at the visible row label: ' +
          el.tag.replace(/\s+/g, ' ').slice(0, 90),
        )
      }
    }

    expect(violations).toEqual([])
  })
})


// ── Invariant: volume math folds bodyweight (#1333) ─────────────────
//
// `set.weight` is the ADDED weight on a `bodyweightLoaded` exercise (LIFT-834),
// so `set.weight * set.reps` is not this app's volume — it is the plate volume
// of a pull-up, which for a plain bodyweight rep is exactly 0. The fold has one
// owner, `effectiveSetWeight`, and every volume site is supposed to route
// through it.
//
// It has now drifted twice for the same structural reason: the fold needs the
// EXERCISE, and a volume loop that has flattened its rows (or was written
// against a `Ref<Exercise[]>` before the flag existed) reaches for the bare
// `.weight` sitting right there. LIFT-834 folded `sessionSummary` and the
// exercise graph and left the weekly trend, the per-tag trend, the calendar day
// summary, the training report and the theme stats un-folded — two different
// answers for the same sets on two screens of the same app — and no behavioural
// test could see it, because not one fixture in any of those five suites sets
// `bodyweightLoaded`. #1328 was the same omission on the inverse direction.
//
// A per-file test only ever pins the sites that existed when it was written,
// which is the failure mode this scan exists to end: a NEW volume sum is
// structurally unable to forget the fold.
describe('Invariant: volume math folds bodyweight through effectiveSetWeight (#1333)', () => {
  // The fold's owner, which necessarily names both halves.
  const OWNER = join('lib', 'bodyweightLoad.ts')

  // A `.weight` multiplied directly by a `.reps` (either order). The trailing
  // `\)*` admits an intervening unit conversion — `toDisplay(s.weight) * s.reps`
  // is the training report's shape and was one of the defects — while the
  // property-chain operand keeps the two halves in ONE product, so
  // `a.weight * 2 + b.reps * 3` (two unrelated products) does not flag. Bare
  // identifiers are deliberately not matched: `epley(weight, reps)` computes
  // `weight * (1 + reps / 30)` on parameters whose caller has already folded.
  const OPERAND = String.raw`[\w$]+(?:\.[\w$]+)*`
  const RAW_VOLUME = new RegExp(
    String.raw`\.weight\b\s*\)*\s*\*\s*${OPERAND}\.reps\b` +
      '|' +
      String.raw`\.reps\b\s*\)*\s*\*\s*${OPERAND}\.weight\b`,
  )

  /** Every raw-volume expression in `source`, comments already stripped. */
  function rawVolumeMatches(source: string): string[] {
    const re = new RegExp(RAW_VOLUME.source, 'g')
    const found: string[] = []
    let m: RegExpExecArray | null
    while ((m = re.exec(source)) !== null) found.push(m[0].replace(/\s+/g, ' '))
    return found
  }

  it('the scan reaches the fold owner and its real consumers (non-vacuity)', () => {
    const files = getSourceFiles()
    const paths = files.map(f => f.path)
    expect(paths).toContain(OWNER)
    // Sanctioned volume sites — if these stop existing (or stop calling the
    // helper) the scan below would pass having proved nothing.
    for (const consumer of [
      join('lib', 'sessionSummary.ts'),
      join('lib', 'trainingReport.ts'),
      join('lib', 'themeStats.ts'),
      join('composables', 'useVolumeTrend.ts'),
      join('composables', 'useTagVolumeTrend.ts'),
      join('composables', 'useCalendarData.ts'),
      join('components', 'ExerciseGraph.vue'),
    ]) {
      expect(paths).toContain(consumer)
      expect(files.find(f => f.path === consumer)!.content).toMatch(/effectiveSetWeight/)
    }
  })

  it('the scan flags the #1333 shapes and ignores comments (self-test)', () => {
    // The five real defects, verbatim in shape.
    expect(RAW_VOLUME.test('byWeek.set(wk, (byWeek.get(wk) ?? 0) + set.weight * set.reps)')).toBe(true)
    expect(RAW_VOLUME.test('const vol = set.weight * set.reps')).toBe(true)
    expect(RAW_VOLUME.test('totalVolume += s.weight * s.reps')).toBe(true)
    expect(RAW_VOLUME.test('sum + toDisplay(s.weight) * s.reps')).toBe(true)
    expect(RAW_VOLUME.test('stats.totalVolume += setInfo.weight * setInfo.reps')).toBe(true)
    // Reversed operand order, and a product split across two lines.
    expect(RAW_VOLUME.test('total += s.reps * s.weight')).toBe(true)
    expect(RAW_VOLUME.test('total +=\n  toDisplay(s.weight) *\n  s.reps')).toBe(true)

    // The fixes, and the shapes that must stay legal.
    expect(RAW_VOLUME.test('const vol = effectiveSetWeight(s, ex) * s.reps')).toBe(false)
    expect(RAW_VOLUME.test('sum + toDisplay(s.effectiveWeight) * s.reps')).toBe(false)
    expect(RAW_VOLUME.test('return Math.round(weight * (1 + reps / 30))')).toBe(false)
    expect(RAW_VOLUME.test('{ weight: s.weight, reps: s.reps }')).toBe(false)
    // Two separate products, not a volume.
    expect(RAW_VOLUME.test('a.weight * 2 + b.reps * 3')).toBe(false)

    // Comments quoting the banned shape must not flag — a guard that fails on
    // its own documentation is a guard people delete.
    expect(RAW_VOLUME.test(stripComments('// totalVolume += s.weight * s.reps'))).toBe(false)
    expect(RAW_VOLUME.test(stripComments(' * volume is `set.weight * set.reps`'))).toBe(false)
  })

  it('no source file multiplies a raw set weight by its reps', () => {
    const violations = getSourceFiles()
      .filter(f => f.path !== OWNER)
      .flatMap(f => rawVolumeMatches(stripComments(f.content)).map(text => ({ path: f.path, text })))
      .map(
        v =>
          `${v.path} — \`${v.text}\` multiplies a raw set weight by its reps. On a ` +
          'bodyweightLoaded exercise `set.weight` is only the ADDED plate weight, ' +
          'so this reports 0 volume for a pure-bodyweight set and undercounts every ' +
          'weighted one (#1333). Multiply `effectiveSetWeight(set, exercise)` ' +
          'instead — it is exactly `set.weight` for every other exercise. If the ' +
          'row has been flattened away from its exercise, resolve the effective ' +
          'weight where the exercise is still in scope (see trainingReport.ts).',
      )

    expect(violations).toEqual([])
  })
})


// ── Invariant: role="button" means keyboard-operable (LIFT-1305) ─────
//
// `role="button"` is a promise to assistive tech: this behaves like a button.
// A native `<button>` keeps that promise for free — it takes focus, and the UA
// synthesises a click for BOTH Enter and Space. An element that only borrows
// the role keeps none of it, so the author has to re-supply all three parts,
// and a partial job is worse than none: the control announces as a button,
// takes a tab stop, and then swallows the key the user was told to press.
//
// The app already had five correct copies of the pattern (the tag/gym/exercise
// manager labels, the calendar cells, the bodyweight rows) when three of the
// four to-beat cards in the log sheet shipped with a bare `@click`, and the
// remaining two `role="button"` divs handled Enter but not Space — Space just
// scrolled the sheet behind them. It is an omission each time, never a
// decision, which is exactly the shape a source scan can end.
//
// Derived rather than enumerated for the same reason as the `role="switch"`
// naming rule above: `accessibility.axe.test.ts` scans a hardcoded list of
// three components, and axe cannot see a missing key handler at all — that is
// a behaviour, not an attribute. This scan covers every custom button that
// exists, including the ones nobody has written a test for.
describe('Invariant: every custom role="button" is keyboard-operable (LIFT-1305)', () => {
  // Literal `role="button"` and the bound form `:role="cond ? 'button' : …"`,
  // in either quote style — a guard that misses a call site reports green over
  // the exact gap it exists to close.
  const BUTTON_ROLE = /[\s:](?:v-bind:)?role\s*=\s*(?:"[^"]*\bbutton\b[^"]*"|'[^']*\bbutton\b[^']*')/g
  const TABINDEX = /[\s:](?:v-bind:)?tabindex\s*=/
  const hasEnter = (tag: string) => /(?:@|v-on:)keydown\.enter\b/.test(tag)
  const hasSpace = (tag: string) => /(?:@|v-on:)keydown\.space\b/.test(tag)

  /** Every element carrying a button role, as its opening-tag text. */
  function buttonRoleTags(source: string): string[] {
    const out: string[] = []
    for (const m of source.matchAll(BUTTON_ROLE)) {
      const start = source.lastIndexOf('<', m.index)
      if (start === -1) continue
      const end = tagEnd(source, start)
      if (end === -1) continue
      out.push(source.slice(start, end + 1))
    }
    return out
  }

  /** A native <button> is keyboard-operable by definition; a borrowed role
   *  needs focusability plus both activation keys re-supplied by hand. */
  function operable(tag: string): boolean {
    if (/^<button[\s/>]/.test(tag)) return true
    return TABINDEX.test(tag) && hasEnter(tag) && hasSpace(tag)
  }

  const vueFiles = () => getSourceFiles().filter(f => f.path.endsWith('.vue'))

  it('reads the real components and finds every custom button (non-vacuity)', () => {
    const paths = vueFiles()
      .filter(f => buttonRoleTags(stripComments(f.content)).length > 0)
      .map(f => f.path)
    // A literal role, and CalendarView's bound `:role="… ? 'button' : undefined"`.
    // If either drops out of the scan, the check below passes vacuously.
    expect(paths).toContain(join('components', 'TagManagerModal.vue'))
    expect(paths).toContain(join('views', 'CalendarView.vue'))
    // The log sheet's to-beat card chain plus the plate-calculator hint.
    const tracker = vueFiles().find(f => f.path.endsWith('WorkoutTracker.vue'))!
    expect(buttonRoleTags(stripComments(tracker.content)).length).toBeGreaterThanOrEqual(5)
  })

  it('flags each missing part and accepts a native button (self-test)', () => {
    const full =
      '<div class="card" role="button" tabindex="0" ' +
      '@click="go" @keydown.enter="go" @keydown.space.prevent="go">x</div>'
    expect(operable(buttonRoleTags(full)[0])).toBe(true)

    // The LIFT-1305 shapes: Space forgotten, Enter forgotten, no tab stop.
    expect(operable(buttonRoleTags(full.replace(' @keydown.space.prevent="go"', ''))[0])).toBe(false)
    expect(operable(buttonRoleTags(full.replace(' @keydown.enter="go"', ''))[0])).toBe(false)
    expect(operable(buttonRoleTags(full.replace(' tabindex="0"', ''))[0])).toBe(false)

    // Bound role + bound tabindex + longform v-on all count.
    const bound =
      '<div :role="on ? \'button\' : undefined" :tabindex="on ? 0 : undefined" ' +
      'v-on:keydown.enter="go" v-on:keydown.space.prevent="go">x</div>'
    expect(buttonRoleTags(bound)).toHaveLength(1)
    expect(operable(buttonRoleTags(bound)[0])).toBe(true)

    // A native <button> needs none of it.
    expect(operable(buttonRoleTags('<button role="button">x</button>')[0])).toBe(true)

    // Single quotes are still a button role; a `>` inside a bound attribute
    // must not end the tag before its handlers.
    expect(buttonRoleTags("<span role='button' tabindex='0'>x</span>")).toHaveLength(1)
    const arrow =
      '<div :role="n > 0 ? \'button\' : undefined" tabindex="0" ' +
      '@keydown.enter="go" @keydown.space="go">x</div>'
    expect(operable(buttonRoleTags(arrow)[0])).toBe(true)

    // Roles that merely contain the letters must not be swept in.
    expect(buttonRoleTags('<div role="progressbar" aria-valuenow="1"></div>')).toHaveLength(0)
  })

  it('no component borrows the button role without re-supplying the keyboard', () => {
    const violations: string[] = []
    for (const file of vueFiles()) {
      for (const tag of buttonRoleTags(stripComments(file.content))) {
        if (operable(tag)) continue
        violations.push(
          `${file.path} — a custom role="button" must also carry tabindex plus ` +
          'BOTH @keydown.enter and @keydown.space, or it announces as a button ' +
          'and then ignores the keys a button responds to (WCAG 2.1.1, ' +
          'LIFT-1305): ' + tag.replace(/\s+/g, ' ').slice(0, 110),
        )
      }
    }

    expect(violations).toEqual([])
  })
})


// ── Invariant: a filter chip announces its own on/off state (LIFT-1469) ─
//
// The filter chip rows are toggle groups in which exactly one chip is "on", and
// `.wtTagChipActive` is what draws that. Three of the four chip kinds bound
// `:aria-pressed` beside it; the two RESET chips — "All Gyms" and "All" — bound
// only the class, so the default state every user launches into (no gym, no tag)
// announced as a row of plain or not-pressed buttons with nothing saying which
// filter was in force. Colour alone carried it: WCAG 1.4.1 (Level A) for the
// state, 4.1.2 for the missing value. Not a corner case either — the active gym
// is persisted device-locally (#961), so a returning user can land on an already
// filtered list and only hear that it is shorter.
//
// Derived rather than enumerated for the same reason as the `role="switch"` and
// `role="button"` scans above. A hardcoded list would pin the four chips that
// exist today, which is precisely how the reset chips came to differ from their
// siblings — and axe cannot see this at all: a `<button>` with an accessible
// name and no `aria-pressed` is valid markup, so "this control has a state it
// is not exposing" is a semantic judgement, not an attribute violation.
// `WorkoutTracker.test.ts` did assert these rows extensively, but every
// assertion read `classes()` — i.e. it checked exactly the visual cue that was
// the whole problem.
//
// Two halves, both keyed on markup that already exists:
//
//   1. Any element binding `wtTagChipActive` must bind `aria-pressed` to the
//      SAME expression. Equality, not mere presence: binding the class off one
//      expression and the announced state off another is the drift this exists
//      to prevent, and re-using the class's own expression makes the visual and
//      announced states one decision. The ACTION chips (`wtTagChipManage`,
//      `wtTagChipClear`) are out of scope by construction rather than by an
//      exception list — they have no on/off state, so they never bind the
//      active class, and `aria-pressed` would be wrong on them.
//
//   2. Every `.wtTagFilterBar` is a labelled `role="group"`. The gym row shipped
//      as one in #961 and the two older tag rows did not, so a user heard a
//      properly-introduced gym group followed by an unlabelled run of buttons
//      ("Push, button") with nothing saying it filtered by tag.

describe('Invariant: every filter chip exposes its state (LIFT-1469)', () => {
  const ACTIVE_CLASS = /wtTagChipActive\s*:/g
  const FILTER_BAR = /wtTagFilterBar/g
  // Leading `\s` or `:` so the shorthand, the `v-bind:` longform and a (wrong)
  // static attribute all match — a static value is caught by the equality
  // check below rather than slipping past the scan.
  const PRESSED_ATTR = /[\s:](?:v-bind:)?aria-pressed\s*=\s*(?:"([^"]*)"|'([^']*)')/
  const LABEL_ATTR = /[\s:](?:v-bind:)?aria-label(?:ledby)?\s*=/
  const GROUP_ROLE = /[\s:](?:v-bind:)?role\s*=\s*(?:"[^"]*\bgroup\b[^"]*"|'[^']*\bgroup\b[^']*')/

  /** The opening tag the match at `idx` belongs to, or '' when the match is not
   *  inside one (a `.wtTagFilterBar` mentioned in a `<style>` block, say). */
  function enclosingTag(source: string, idx: number): string {
    const start = source.lastIndexOf('<', idx)
    if (start === -1 || !/^<[\w-]/.test(source.slice(start, start + 2))) return ''
    const end = tagEnd(source, start)
    // `end < idx` means the tag closed before the match — so the match is in the
    // element's CONTENT or in some other construct, not in its attributes.
    if (end === -1 || end < idx) return ''
    return source.slice(start, end + 1)
  }

  /** The expression bound to `wtTagChipActive:` — read to the `,` or `}` that
   *  ends it at depth 0, so `a && b` and `f(x, y)` both survive intact. */
  function activeExpression(source: string, from: number): string {
    let depth = 0
    let quote: string | null = null
    for (let i = from; i < source.length; i++) {
      const c = source[i]
      if (quote) {
        if (c === quote) quote = null
        continue
      }
      if (c === '"' || c === "'" || c === '`') { quote = c; continue }
      if (c === '{' || c === '[' || c === '(') { depth++; continue }
      if (depth > 0 && (c === '}' || c === ']' || c === ')')) { depth--; continue }
      if (depth === 0 && (c === ',' || c === '}')) return source.slice(from, i)
    }
    return source.slice(from)
  }

  /**
   * Collapse whitespace, and drop a redundant boolean→string ternary tail.
   * `:aria-pressed="x"` and `:aria-pressed="x ? 'true' : 'false'"` render the
   * identical attribute (Vue passes a bound boolean straight to `setAttribute`,
   * and `aria-pressed` is not an HTML boolean attribute), and four components
   * already use the longer form. Normalizing means the guard tests whether the
   * two states can DRIFT, not which of two identical spellings was chosen.
   */
  function normalizeExpr(expr: string): string {
    return expr
      .replace(/\?\s*(['"])true\1\s*:\s*(['"])false\2\s*$/, '')
      .trim()
      .replace(/\s+/g, ' ')
  }

  /** Every chip binding the active class, as { tag, active, pressed }. */
  function activeChips(source: string): { tag: string; active: string; pressed: string | null }[] {
    const out: { tag: string; active: string; pressed: string | null }[] = []
    for (const m of source.matchAll(ACTIVE_CLASS)) {
      const tag = enclosingTag(source, m.index)
      if (!tag) continue
      const p = PRESSED_ATTR.exec(tag)
      out.push({
        tag,
        active: normalizeExpr(activeExpression(source, m.index + m[0].length)),
        pressed: p ? normalizeExpr(p[1] ?? p[2]) : null,
      })
    }
    return out
  }

  /** Every filter-bar container, as its opening-tag text. */
  function filterBars(source: string): string[] {
    const out: string[] = []
    for (const m of source.matchAll(FILTER_BAR)) {
      const tag = enclosingTag(source, m.index)
      if (tag) out.push(tag)
    }
    return out
  }

  const vueFiles = () => getSourceFiles().filter(f => f.path.endsWith('.vue'))

  it('reads the real components and finds every chip and row (non-vacuity)', () => {
    const tracker = vueFiles().find(f => f.path.endsWith('WorkoutTracker.vue'))!
    const calendar = vueFiles().find(f => f.path.endsWith('CalendarView.vue'))!
    // Two reset chips + the gym and tag `v-for` chips; if any drops out of the
    // scan the check below passes vacuously over the exact gap it exists for.
    expect(activeChips(stripComments(tracker.content))).toHaveLength(4)
    expect(activeChips(stripComments(calendar.content))).toHaveLength(1)
    expect(filterBars(stripComments(tracker.content))).toHaveLength(2)
    expect(filterBars(stripComments(calendar.content))).toHaveLength(1)
  })

  it('flags the LIFT-1469 shapes and accepts each correct spelling (self-test)', () => {
    const reset =
      '<button :class="[\'wtTagChip\', { wtTagChipActive: !effectiveGymFilter }]" ' +
      'aria-label="Show exercises from all gyms">All Gyms</button>'
    // The chip as it shipped: styled active, announcing nothing.
    expect(activeChips(reset)[0].pressed).toBe(null)

    const fixed = reset.replace('aria-label=', ':aria-pressed="!effectiveGymFilter" aria-label=')
    expect(activeChips(fixed)[0].pressed).toBe(activeChips(fixed)[0].active)

    // The redundant-ternary spelling is the same state, not a violation.
    const ternary = reset.replace(
      'aria-label=',
      ':aria-pressed="!effectiveGymFilter ? \'true\' : \'false\'" aria-label=',
    )
    expect(activeChips(ternary)[0].pressed).toBe(activeChips(ternary)[0].active)

    // Drift — the class and the announced state read different things.
    const drifted = reset.replace('aria-label=', ':aria-pressed="somethingElse" aria-label=')
    expect(activeChips(drifted)[0].pressed).not.toBe(activeChips(drifted)[0].active)

    // A hardcoded state is drift too: it can never go back to false.
    const frozen = reset.replace('aria-label=', 'aria-pressed="true" aria-label=')
    expect(activeChips(frozen)[0].pressed).not.toBe(activeChips(frozen)[0].active)

    // A multi-clause expression must survive the `,`/`}` scan intact.
    const compound =
      '<button :class="[\'wtTagChip\', { wtTagChipActive: a.length === 0 && !q }]" ' +
      ':aria-pressed="a.length === 0 && !q">All</button>'
    expect(activeChips(compound)[0].active).toBe('a.length === 0 && !q')
    expect(activeChips(compound)[0].pressed).toBe(activeChips(compound)[0].active)

    // The action chips never bind the active class, so they are out of scope
    // without an exception list — `aria-pressed` would be wrong on them.
    expect(activeChips('<button class="wtTagChip wtTagChipManage">Manage</button>')).toHaveLength(0)

    // Rows: labelled group accepted, bare div flagged, CSS mention ignored.
    expect(filterBars('<div class="wtTagFilterBar" role="group" aria-label="Filter by tag">')).toHaveLength(1)
    expect(GROUP_ROLE.test(filterBars('<div class="wtTagFilterBar">')[0])).toBe(false)
    expect(filterBars('<style>\n.wtTagFilterBar { gap: 8px; }\n</style>')).toHaveLength(0)
  })

  it('no filter chip conveys its active state by colour alone', () => {
    const violations: string[] = []
    for (const file of vueFiles()) {
      for (const chip of activeChips(stripComments(file.content))) {
        if (chip.pressed === chip.active) continue
        violations.push(
          `${file.path} — a chip binding wtTagChipActive must bind aria-pressed ` +
          `to the SAME expression, or its on/off state is conveyed by colour ` +
          `alone (WCAG 1.4.1/4.1.2, LIFT-1469). class="${chip.active}" vs ` +
          `aria-pressed=${chip.pressed === null ? 'absent' : `"${chip.pressed}"`}: ` +
          chip.tag.replace(/\s+/g, ' ').slice(0, 110),
        )
      }
    }

    expect(violations).toEqual([])
  })

  it('every filter chip row is an introduced group', () => {
    const violations: string[] = []
    for (const file of vueFiles()) {
      for (const tag of filterBars(stripComments(file.content))) {
        if (GROUP_ROLE.test(tag) && LABEL_ATTR.test(tag)) continue
        violations.push(
          `${file.path} — a .wtTagFilterBar must carry role="group" and an ` +
          'aria-label, or its chips are announced as an unintroduced run of ' +
          'buttons with nothing saying what they filter (LIFT-1469): ' +
          tag.replace(/\s+/g, ' ').slice(0, 110),
        )
      }
    }

    expect(violations).toEqual([])
  })
})

// ── Invariant: every WorkoutSet field is synced or preserved (#1357) ─
//
// A `WorkoutSet` field is in one of exactly two states, and there is no third:
// either the `sets` table has a column for it (so `_enqueueSetUpsert` sends it
// and `mapRemoteSet` reads it back), or it lives on the device only and must be
// carried across a merge by `LOCAL_ONLY_SET_FIELDS`.
//
// `rpe` (#617) and `bodyweight` (LIFT-834) shipped in neither. `mergeEntities`
// picks an exercise wholesale by last-write-wins, sets and all, and the union
// after it only adds sets the winner is MISSING — so when the remote row won (a
// rename on a second device is enough), every set present on both sides was
// replaced by the server's copy of itself, and the two fields the server cannot
// carry were gone. Silent, routine, and committed to localStorage, so the next
// cold start loaded the stripped copy.
//
// Derived rather than enumerated because the failure is an OMISSION: adding an
// optional field to `WorkoutSet` is a one-line edit, and nothing about it
// prompts the author to think about a merge three files away. Deriving both
// sides means a new field has to be given one of the two homes or this fails.
describe('Invariant: every WorkoutSet field is synced or locally preserved (#1357)', () => {
  const WORKOUT_STORE = readFileSync(join(STORES_DIR, 'workout.ts'), 'utf-8')
  const REMOTE_ROWS = readFileSync(join(SRC_DIR, 'lib/remoteRows.ts'), 'utf-8')
  const PRESERVER = readFileSync(join(SRC_DIR, 'lib/localOnlySetFields.ts'), 'utf-8')

  /** Property names declared in `export interface <name> { … }`, comments stripped. */
  function interfaceFields(source: string, name: string): Set<string> {
    const start = source.indexOf(`export interface ${name} {`)
    if (start === -1) return new Set()
    const from = source.indexOf('{', start)
    let depth = 0
    let end = -1
    for (let i = from; i < source.length; i++) {
      if (source[i] === '{') depth++
      else if (source[i] === '}' && --depth === 0) { end = i; break }
    }
    const body = stripComments(source.slice(from + 1, end))
    return new Set([...body.matchAll(/^\s*([A-Za-z_$][\w$]*)\??\s*:/gm)].map(m => m[1]))
  }

  /** Domain keys the given mapper assigns from a remote row. */
  function mappedFields(source: string, marker: string): Set<string> {
    const start = source.indexOf(marker)
    if (start === -1) return new Set()
    const body = stripComments(source.slice(start, source.indexOf('\n}', start)))
    return new Set([...body.matchAll(/^\s*([A-Za-z_$][\w$]*)\s*:/gm)].map(m => m[1]))
  }

  /** Members of the `LOCAL_ONLY_SET_FIELDS` tuple. */
  function preservedFields(): Set<string> {
    const decl = PRESERVER.slice(PRESERVER.indexOf('export const LOCAL_ONLY_SET_FIELDS'))
    const literal = decl.slice(decl.indexOf('['), decl.indexOf(']') + 1)
    return new Set((literal.match(/'[\w$]+'/g) ?? []).map(q => q.slice(1, -1)))
  }

  it('the extractors read real declarations (non-vacuity)', () => {
    const fields = interfaceFields(WORKOUT_STORE, 'WorkoutSet')
    // Anchors on both sides of the split, so neither extractor can go empty and
    // report green over a rule it never actually evaluated.
    for (const f of ['id', 'date', 'weight', 'reps', 'estimated1RM', 'rpe', 'bodyweight']) {
      expect(fields.has(f)).toBe(true)
    }
    // A JSDoc'd field must survive comment stripping — `createdAt` and
    // `bodyweight` both carry multi-line blocks that name other fields.
    expect(fields.has('createdAt')).toBe(true)
    expect(mappedFields(REMOTE_ROWS, 'export function mapRemoteSet').has('estimated1RM')).toBe(true)
    expect(preservedFields()).toEqual(new Set(['rpe', 'bodyweight']))
  })

  it('the derivation flags a field that is neither synced nor preserved (self-test)', () => {
    const source = [
      'export interface Fake {',
      '  id: string',
      '  /** A comment naming rpe: 9 must not register as a field. */',
      '  tempo?: number',
      '}',
    ].join('\n')
    const fields = interfaceFields(source, 'Fake')
    expect(fields).toEqual(new Set(['id', 'tempo']))
    expect([...fields].filter(f => !new Set(['id']).has(f))).toEqual(['tempo'])
  })

  it('no WorkoutSet field is both un-synced and unpreserved', () => {
    const mapped = mappedFields(REMOTE_ROWS, 'export function mapRemoteSet')
    const preserved = preservedFields()
    const orphans = [...interfaceFields(WORKOUT_STORE, 'WorkoutSet')]
      .filter(f => !mapped.has(f) && !preserved.has(f))

    expect(orphans, orphans.length === 0 ? '' :
      `WorkoutSet.${orphans.join(', WorkoutSet.')} round-trips through neither ` +
      'Supabase (mapRemoteSet) nor LOCAL_ONLY_SET_FIELDS, so a remote-winning ' +
      'merge silently erases it for every set that exists on both sides ' +
      '(#1357). Give it a `sets` column, or add it to LOCAL_ONLY_SET_FIELDS.',
    ).toEqual([])
  })

  it('nothing is listed as local-only that the sync path actually carries', () => {
    // The mirror failure: once a field gains a column, remote-wins has to keep
    // meaning remote-wins, so it must leave the preserved list in the same
    // commit — restore would otherwise re-attach a stale local value.
    const mapped = mappedFields(REMOTE_ROWS, 'export function mapRemoteSet')
    expect([...preservedFields()].filter(f => mapped.has(f))).toEqual([])
  })
})

// ── Invariant: a set-history surface names its load once (LIFT-1373) ──
//
// `set.weight` is the ADDED portion on a `bodyweightLoaded` exercise, never
// the load — that is the whole premise of LIFT-834. Every surface that reads a
// stored set back rendered it bare anyway, so a pure-bodyweight set showed
// "0 lbs × 12" beside an e1RM computed off the folded load: the same row
// saying the lifter moved nothing and estimating a 224 lb max.
//
// The rule is DERIVED rather than enumerated. A component that interpolates a
// stored set's `estimated1RM` is, by construction, showing a folded number —
// so it is showing the load's other half too, and must name that half through
// the one formatter. A hardcoded list of components would only ever pin the
// three that existed when it was written, which is exactly how these three
// drifted apart in the first place (and how #1333's five volume sums survived
// LIFT-834). axe cannot see this at all: "0 lbs" is valid, well-labelled,
// contrast-passing text that happens to be a lie.
describe('Invariant: a stored-set surface renders its load via formatSetLoad (LIFT-1373)', () => {
  /** `{{ … estimated1RM … }}` inside a `<template>` block — a rendered e1RM. */
  const RENDERS_E1RM = /\{\{[^}]*\bestimated1RM\b[^}]*\}\}/
  const USES_FORMATTER = /\b(?:formatSetLoad|setLoadParts)\b/

  function templateOf(content: string): string {
    const start = content.indexOf('<template>')
    const end = content.lastIndexOf('</template>')
    return start === -1 || end <= start ? '' : content.slice(start, end)
  }

  const surfaces = getSourceFiles()
    .filter(f => f.path.endsWith('.vue') && RENDERS_E1RM.test(templateOf(f.content)))

  it('finds the known set-history surfaces', () => {
    // Non-vacuity: a broken walk or regex would otherwise pass while scanning
    // nothing. These three are the app's set-history read-back surfaces.
    expect(surfaces.map(f => f.path).sort()).toEqual([
      join('components', 'WorkoutTimeline.vue'),
      join('views', 'CalendarView.vue'),
      join('views', 'ExerciseDetailModal.vue'),
    ])
  })

  it('every one of them names the load through the shared formatter', () => {
    const violations = surfaces
      .filter(f => !USES_FORMATTER.test(f.content))
      .map(f => f.path)

    expect(violations, violations.length === 0 ? '' :
      `${violations.join(', ')} renders a stored set's estimated1RM — a load ` +
      'with bodyweight folded in — but derives the weight beside it itself. ' +
      'On a bodyweightLoaded exercise that prints the ADDED portion as if it ' +
      'were the load ("0 lbs × 12" next to a ~224 e1RM). Use formatSetLoad / ' +
      'setLoadParts from lib/bodyweightLoad.',
    ).toEqual([])
  })
})

// The same rule one step earlier in the flow: the log sheet's quick-fill
// surfaces don't render a STORED set, they OFFER one — a usual-ladder rung, a
// last-session chip, the overload nudge's target. Every weight they carry is
// an ADDED weight all the same, so printed bare they say "0 × 12" for the
// ordinary pull-up (LIFT-1486) — the contradiction above, re-asserted by the
// suggestion sitting directly over the to-beat card that spells the word out.
//
// The scan above cannot see any of these: it keys on a template interpolating
// `estimated1RM`, and a suggestion has none to render. So this one keys on the
// suggestion SOURCES instead — the fields those surfaces read a load out of —
// and derives the call sites, which is the half that drifts. A hardcoded list
// of template lines would only pin the four that exist today, which is exactly
// how the chips came to disagree with the card beneath them.
//
// LIFT-1566 found the gap one level up, in the list of sources. The to-beat
// cards and the intensity rows read their loads out of four sources it never
// named — the card's target, the best that target is measured against, the
// typed field value, and an intensity row's weight — so six strings printed
// an added weight bare ("0 lbs × 13", in the same card chain as "Bodyweight ×
// 12") under a guard that passed. They are named below, and the last two cases
// stop asking for the next one to be named.
describe('Invariant: the log sheet words an ADDED load through the formatter (LIFT-1486, LIFT-1566)', () => {
  /**
   * A load in ADDED space, as named in WorkoutTracker's template:
   * `…weightLbs` covers the usual-ladder rung and the session plan's top set,
   * and the overload nudge has its own two fields (`displayWeight` is already
   * display-space, `fromWeightLbs` is raw lbs). `….weight` is a set or a
   * set-shaped row: the last-session chip's `s`, an intensity `row`. The
   * to-beat card's target and the best under it are `prTargetWeight` and
   * `bestWeightAtReps`, and `weight!` is the typed field value, in the shape
   * every template read of that nullable ref has needed.
   */
  const SUGGESTION_LOAD = /\b\w+\.weightLbs\b|\boverloadNudge\.(?:displayWeight|fromWeightLbs)\b|\b\w+\.weight\b|\bprTargetWeight\b|\bbestWeightAtReps\b|\bweight!/g
  /** The sanctioned wrappers, optionally around the unit conversion. */
  const WORDED = /(?:addedLoadValue|addedLoadLabel|planTopSetLoad|rungLoadText)\(\s*(?:displayWeight\(\s*)?(?:toLbs\(\s*)?$/

  /**
   * A template with everything that is not a RENDER blanked out, length for
   * length so the offsets the WORDED look-behind reads stay put: HTML comments,
   * which name these sources while explaining them, and the values of the
   * directives that TEST or BIND a load rather than print one. The card's
   * `v-else-if="prTargetWeight"` decides whether it shows; it is not the card
   * saying "30 lbs". Anything else stays in, so an unrecognised binding fails
   * the rule rather than slipping past it.
   */
  function renderedTemplate(content: string): string {
    const start = content.indexOf('<template>')
    const end = content.lastIndexOf('</template>')
    if (start === -1 || end <= start) return ''
    const blank = (s: string) => s.replace(/[^\n]/g, ' ')
    return content.slice(start, end)
      .replace(/<!--[\s\S]*?-->/g, blank)
      .replace(
        /(\s(?:v-(?:if|else-if|show|for|memo)|v-model(?:\.\w+)*|:key|v-bind:key|@[\w.:-]+|v-on:[\w.:-]+)=")([^"]*)"/g,
        (_, attr: string, value: string) => `${attr}${blank(value)}"`,
      )
  }

  /** Every added load in `rendered` that is not inside a sanctioned wrapper. */
  function unworded(rendered: string): string[] {
    return [...rendered.matchAll(SUGGESTION_LOAD)]
      .filter(m => !WORDED.test(rendered.slice(0, m.index)))
      .map(m => m[0])
  }

  const tracker = getSourceFiles()
    .find(f => f.path === join('components', 'WorkoutTracker.vue'))!
  const rendered = renderedTemplate(tracker.content)
  const loads = [...rendered.matchAll(SUGGESTION_LOAD)].map(m => m[0])

  it('finds the sheet\'s added loads', () => {
    // Non-vacuity, per source: a typo in one alternative would silently stop it
    // matching, and the rule below would pass over code it never read — the
    // failure LIFT-1412 documents. `weight!` matches nothing today (the typed
    // value is worded in `typedLoadLabel`), so the self-test pins it instead.
    expect(rendered.length).toBeGreaterThan(0)
    for (const source of [
      's.weight', 'row.weight', 'overloadNudge.displayWeight', 'overloadNudge.fromWeightLbs',
      'prTargetWeight', 'bestWeightAtReps',
    ]) {
      expect(loads, `found no rendered ${source} in WorkoutTracker's template`).toContain(source)
    }
  })

  it('flags a bare added load and passes a worded one (self-test)', () => {
    // The shapes this issue shipped, plus the three things that must NOT count:
    // a comment naming a source, a condition testing one, a handler filling one.
    const sample = renderedTemplate([
      '<template>',
      '  <!-- prTargetWeight is the ADDED target -->',
      '  <div v-else-if="prTargetWeight" @click="fill(row.weight)">',
      '    <span>{{ displayWeight(toLbs(weight!)) }} {{ weightUnit }}</span>',
      '    <span>{{ addedLoadLabel(displayWeight(toLbs(weight!))) }}</span>',
      '    <span>{{ prTargetWeight }} {{ weightUnit }}</span>',
      '    <span :aria-label="`${row.weight} ${weightUnit}`">{{ addedLoadLabel(row.weight) }}</span>',
      '  </div>',
      '</template>',
    ].join('\n'))
    expect(unworded(sample)).toEqual(['weight!', 'prTargetWeight', 'row.weight'])
  })

  it('renders every one of them through the shared formatter', () => {
    const violations = unworded(rendered)

    expect(violations, violations.length === 0 ? '' :
      `WorkoutTracker.vue renders ${violations.join(', ')} directly. That is an ` +
      'ADDED weight, so on a bodyweightLoaded exercise it prints "0 × 12" or ' +
      '"0 lbs" for a plain bodyweight set. Route it through addedLoadValue / ' +
      'addedLoadLabel (a suggestion, or a figure set against one, worded with ' +
      'the fold in effect now) or planTopSetLoad (a read-back, worded with the ' +
      'set\'s own capture).',
    ).toEqual([])
  })

  /**
   * The source list is still a list, and LIFT-1566 is what a list costs. What
   * the six strings it missed had in common was a SHAPE: a number printed
   * beside the bare unit. On this sheet that shape is decidable. A weight worded
   * through the formatter carries its own unit, so whatever is rendered as
   * `{{ x }} {{ weightUnit }}` must be a load that is already WHOLE (an e1RM, or
   * the max a percentage is taken of, both folded at the source per #1328) or
   * equipment, which reads the same in either space (a bar, a plate). Anything
   * else is an added weight printed bare. So every such expression needs a
   * verdict here, the reconciliation LIFT-1438 uses for root directories: a new
   * number beside the unit gets decided when it is written instead of
   * inheriting whatever a list of names happens to say. It also catches the
   * formatter's own trap: `{{ addedLoadValue(x) }} {{ weightUnit }}` renders
   * "Bodyweight lbs" (#1385).
   */
  const BESIDE_UNIT = /\{\{\s*([^{}]+?)\s*\}\}\s*\{\{\s*weightUnit\s*\}\}|\$\{\s*([^{}]+?)\s*\}\s*\$\{\s*weightUnit\s*\}/g
  const WHOLE_LOADS = new Map<string, string>([
    ['liveEstimate', 'the live 1RM estimate: epley over the folded load (#1328)'],
    ['displayWeight(intensityOneRM!)', 'the max an intensity percentage is taken of: the folded PR'],
    ['row.e1rm', "an intensity row's e1RM: of the whole load, not the row's added weight"],
    ['liveXPPreview.best1RM', 'the best e1RM a typed set is scored against'],
    ['currentBarWeight', 'the bar'],
    ['newExerciseBarWeight', 'the bar, on the new-exercise form'],
    ['denom', 'a plate'],
  ])
  const besideUnit = [...rendered.matchAll(BESIDE_UNIT)].map(m => (m[1] ?? m[2]).trim())

  it('prints nothing beside the bare unit but a whole load or equipment', () => {
    // Non-vacuity: the sheet's e1RM readouts always render there.
    expect(besideUnit).toContain('liveEstimate')
    expect(besideUnit).toContain('row.e1rm')

    const unclassified = [...new Set(besideUnit)].filter(x => !WHOLE_LOADS.has(x))
    expect(unclassified, unclassified.length === 0 ? '' :
      `WorkoutTracker.vue prints ${unclassified.join(', ')} beside a bare ` +
      '{{ weightUnit }}. If it is an ADDED weight (the field, a suggestion, a ' +
      'best read off set.weight), word it with addedLoadLabel, which carries ' +
      'its own unit: on a bodyweightLoaded lift a bare one reads "0 lbs" for a ' +
      'plain pull-up. If it is a whole load (an e1RM) or equipment, add it to ' +
      'WHOLE_LOADS with the reason.',
    ).toEqual([])
  })

  it('holds no verdict for a number the sheet no longer prints', () => {
    // The other way the list rots: a stale entry pre-approves whatever later
    // reuses its name.
    expect([...WHOLE_LOADS.keys()].filter(k => !besideUnit.includes(k))).toEqual([])
  })
})

/**
 * `ExercisePickerModal` owns the "Choose Exercise" sheet. CalendarView shipped a
 * hand-rolled copy of its markup, and the copy drifted the way copies do: it
 * listed `store.exercises` raw, so an exercise archived on the Workouts tab
 * still offered itself here, and it never grew the "+ New exercise" row the
 * original added — leaving a user with no exercises a modal with an empty body
 * and only Cancel (LIFT-1375).
 *
 * No behavioural test could catch that: a spec for the component only ever
 * mounts the component, and a spec for the copy asserts the copy's own
 * behaviour. The guard has to be structural — the picker's row markup may
 * appear in exactly one file, so a second host is forced through the props and
 * emits the first one already defines.
 */
describe('Invariant: the exercise picker has one implementation (LIFT-1375)', () => {
  const PICKER = join('components', 'ExercisePickerModal.vue')
  const ROW_CLASS = 'wtExPickerRow'

  const pickerVueFiles = () => getSourceFiles().filter(f => f.path.endsWith('.vue'))

  it('finds the picker and its row markup (non-vacuity)', () => {
    const picker = pickerVueFiles().find(f => f.path === PICKER)
    expect(picker, PICKER + " is the picker's one implementation").toBeDefined()
    expect(picker!.content).toContain(ROW_CLASS)
  })

  it('is reached by every host through the component, not a copy', () => {
    const hosts = pickerVueFiles()
      .filter(f => f.path !== PICKER && /import\s+ExercisePickerModal\s+from/.test(f.content))
      .map(f => f.path)

    // Both logging surfaces: the Workouts tab's quick-log picker and the
    // Calendar tab's backfill picker. If either drops out, the scan below
    // passes vacuously.
    expect(hosts).toContain(join('components', 'WorkoutTracker.vue'))
    expect(hosts).toContain(join('views', 'CalendarView.vue'))
  })

  it('renders the picker rows in exactly one file', () => {
    const copies = pickerVueFiles()
      .filter(f => f.path !== PICKER && stripComments(f.content).includes(ROW_CLASS))
      .map(f => f.path)

    expect(copies, copies.length === 0 ? '' :
      copies.join(', ') + ' render .' + ROW_CLASS + ' markup of their own instead ' +
      'of using ExercisePickerModal. A second copy of this sheet drifts from the ' +
      "first — the calendar's leaked archived exercises and lost the " +
      '"+ New exercise" row (LIFT-1375). Import the component, bind `exercises`, ' +
      'and handle `select` + `create-new` instead.',
    ).toEqual([])
  })

  /**
   * A host that traps focus into the picker must focus the DIALOG, not its
   * first focusable descendant (LIFT-1462).
   *
   * `useFocusTrap` focuses the first focusable by default, which was harmless
   * while that was an exercise row `<button>`. The search field made it a text
   * input, and on iOS a programmatically-focused input shows a caret, withholds
   * the soft keyboard, and won't raise it on a later tap either — the field is
   * already focused (#830). The picker would open onto a dead search box.
   *
   * Derived from the ids the picker's dialog can carry rather than a list of
   * hosts, because the host that needs this most does not exist yet:
   * WorkoutTracker drives the picker with a bare ref today, and LIFT-1380 is
   * open to route it through `useModal` — at which point this rule starts
   * applying to it with nothing further to remember.
   */
  it('focuses the dialog, not the search field, wherever it traps focus', () => {
    const files = getSourceFiles()
    const picker = files.find(f => f.path === PICKER)!

    // Every id the picker's <h2> can carry: the prop default plus each literal
    // bound by a host.
    const titleIds = new Set<string>()
    const defaultId = picker.content.match(/titleId:\s*'([^']+)'/)
    if (defaultId) titleIds.add(defaultId[1])
    for (const f of files) {
      for (const m of f.content.matchAll(/<ExercisePickerModal\b[^>]*?\btitle-id="([^"]+)"/gs)) {
        titleIds.add(m[1])
      }
    }
    expect(titleIds.size, 'found no picker dialog ids — the scan below is vacuous')
      .toBeGreaterThan(0)

    // `useModal({ ... })` calls whose selector names one of those dialogs.
    const trapping: { path: string; options: string }[] = []
    for (const f of files) {
      for (const m of stripComments(f.content).matchAll(/useModal\(\s*\{([\s\S]*?)\}\s*\)/g)) {
        if ([...titleIds].some(id => m[1].includes(id))) {
          trapping.push({ path: f.path, options: m[1] })
        }
      }
    }
    expect(trapping.length, 'no host traps focus into the picker — the scan below is vacuous')
      .toBeGreaterThan(0)

    const violations = trapping
      .filter(t => !/focusContainer:\s*true/.test(t.options))
      .map(t => t.path)

    expect(violations, violations.length === 0 ? '' :
      violations.join(', ') + ' traps focus into the exercise picker without ' +
      '`focusContainer: true`, so the trap focuses the first focusable — the ' +
      'search field once the list passes the threshold (LIFT-1462). On iOS that ' +
      'shows a caret, withholds the keyboard, and will not raise it on a later ' +
      'tap either, because the field is already focused (#830).',
    ).toEqual([])
  })
})

// ── Invariant: the foreground-resume signal set is defined once (LIFT-1392) ──

/**
 * "The app came back to the foreground" has no single reliable event on the App
 * Store target: LIFT-784 established that `visibilitychange` is unreliable in
 * WKWebView on resume from background, so the answer is the redundant set
 * `visibilitychange` + `focus` + `pageshow`. Two modules hand-rolled that set
 * and they drifted — `useSyncRecovery` registered two of the three while its
 * doc comment claimed parity with `useAuth`, so the WKWebView resume the
 * rationale was written for refreshed the token and never ran the four-store
 * read-path recovery (LIFT-1226).
 *
 * The set now lives in `lib/foregroundResume.ts` and nowhere else. The scan keys
 * on the window `focus`/`pageshow` listeners because those are what distinguish
 * a RESUME detector from a visibility STATE MACHINE: `useWakeLock`,
 * `useNotification`'s background tracker, App.vue's app-icon badge and
 * `useServiceWorker`'s update poll all want `visibilitychange` alone (several
 * need the hide edge too) and are deliberately untouched by this rule.
 *
 * Derived rather than enumerated: a hardcoded consumer list pins only the call
 * sites that existed when it was written, which is exactly how these two copies
 * drifted apart in the first place.
 */
describe('Invariant: the foreground-resume signal set is defined once (LIFT-1392)', () => {
  const OWNER = join('lib', 'foregroundResume.ts')
  const RESUME_EVENTS = ['focus', 'pageshow'] as const
  /** `window.addEventListener('focus'|'pageshow'` — element focus handlers are not this. */
  const WINDOW_RESUME_LISTENER = /\bwindow\s*\.\s*addEventListener\(\s*['"](focus|pageshow)['"]/

  it('the owner registers the whole set (non-vacuity)', () => {
    const owner = getSourceFiles().find(f => f.path === OWNER)
    expect(owner, OWNER + ' owns the foreground-resume signal set').toBeDefined()

    const body = stripComments(owner!.content)
    for (const event of ['visibilitychange', ...RESUME_EVENTS]) {
      expect(
        body,
        `${OWNER} no longer registers '${event}'. All three are load-bearing: ` +
        'no one of them fires reliably on a WKWebView resume (LIFT-784), which ' +
        'is the entire reason this module exists.',
      ).toContain(`'${event}'`)
    }
  })

  it('both lifecycle consumers route through it (non-vacuity)', () => {
    // If either stops importing the owner, the scan below would pass by having
    // nothing left to compare against.
    const importsOwner = getSourceFiles()
      .filter(f => /from\s+'[./]*(?:\.\.\/)*lib\/foregroundResume'/.test(f.content))
      .map(f => f.path)

    expect(importsOwner).toContain(join('composables', 'useAuth.ts'))
    expect(importsOwner).toContain(join('composables', 'useSyncRecovery.ts'))
  })

  it('no other file hand-rolls a window resume listener', () => {
    const violations = getSourceFiles()
      .filter(f => f.path !== OWNER && WINDOW_RESUME_LISTENER.test(stripComments(f.content)))
      .map(f =>
        `${f.path} — registers a window 'focus'/'pageshow' listener of its own. ` +
        'That is half of the WKWebView resume set (LIFT-784), and a partial copy ' +
        'is what silently disabled read-path recovery on resume (LIFT-1392). ' +
        'Call onForegroundResume() from lib/foregroundResume.ts instead; it ' +
        'takes an onHide for consumers that also need the background edge.',
      )

    expect(violations).toEqual([])
  })

  it('the scan flags a hand-rolled set and ignores comments and element focus (self-test)', () => {
    expect(WINDOW_RESUME_LISTENER.test("window.addEventListener('pageshow', onResume)")).toBe(true)
    expect(WINDOW_RESUME_LISTENER.test("window.addEventListener('focus', resume)")).toBe(true)
    // Not a resume signal: a state machine over visibility, or a field's own focus.
    expect(WINDOW_RESUME_LISTENER.test("document.addEventListener('visibilitychange', onVis)")).toBe(false)
    expect(WINDOW_RESUME_LISTENER.test("input.addEventListener('focus', onFieldFocus)")).toBe(false)
    expect(WINDOW_RESUME_LISTENER.test(stripComments("// window.addEventListener('focus', resume)"))).toBe(false)
  })
})

// ── Invariant: a merge timestamp has somebody stamping it (LIFT-1401) ────────
// Guard: last-write-wins is only a conflict resolution if the timestamps it
// compares actually move. `mergeEntities` scores an exact tie as a LOCAL win
// (`localTime >= remoteTime`) and both fetch paths re-push every local win, so
// a table whose server-side `updated_at` is frozen at its INSERT-time
// `default now()` does not merely resolve conflicts badly — **a remote edit can
// never win.** Device A keeps the stale value, re-upserts it over device B's
// edit, and never converges, because it wins its own merge every time.
//
// The stamp has exactly two possible authorities: the client can send the
// column in its upsert payload (`user_preferences` does), or a `before update`
// trigger can maintain it server-side (what `20250401000000` declares for the
// three collection tables). A table with NEITHER is the defect, and it is
// invisible from the client: nothing errors, nothing logs, the write reports
// success, and every test passes because every database built from
// `supabase/migrations` has the trigger. Production did not — LIFT-1397's
// `db push` answered SQLSTATE 42704 for `trg_exercises_updated_at`, proving
// that file never ran there — which is the whole lesson: **prod's schema is not
// the migration history**, and the one database where this can be wrong is the
// only one nothing looks at.
//
// So be clear about what this scan can and cannot do. It reads the DECLARED
// schema, so it can only ever catch the next table added with no stamp
// authority, or a trigger a migration suppresses and forgets to restore. It
// cannot see production, and nothing in CI can — the repair for a catalog that
// has drifted is a migration that assumes nothing it does not itself create
// (`20260910000000_restore_updated_at_triggers.sql`). The layer in between —
// "the corpus, applied to a real Postgres, produces a trigger that actually
// FIRES" — is `supabaseIntegration.test.ts`, which is where a trigger attached
// to a missing function or left DISABLED would show up.
//
// The subject is DERIVED from `remoteRows.ts` rather than listed here: a mapper
// that builds an `updated_at` is by construction feeding the LWW merge, so a
// future merged table is covered the day its mapper is written. Listing tables
// would pin only the ones that existed today — the enumeration-drift class of
// LIFT-1039 and #1357. `sets` joined the scope by exactly that route: it was
// out while sets rode along inside their exercise's array, and came in the day
// `mapRemoteSet` started building an `updated_at` for per-set last-write-wins
// (LIFT-1523) — at which point `trg_sets_updated_at` stopped being parity with
// the declared history and became what decides whose copy of a set survives.
// `user_progression` is out of scope —
// its `updated_at` column is written by nobody and read by nobody (its merge is
// a field-wise union, not LWW), so requiring a stamp for it would be a false
// positive, and the derivation excludes it without needing an exemption.
describe('Invariant: a Capacitor plugin proxy is never the value a promise resolves with (#1420)', () => {
  // `registerPlugin` returns a Proxy whose `get` trap turns EVERY property read
  // into a plugin method call — `then` included (only `$typeof`, `toJSON` and
  // the listener methods are special-cased). Resolving a promise with the proxy
  // (`import('@capgo/capacitor-health').then(m => m.Health)`, or returning it
  // from an async function) makes the engine call `Health.then(resolve, reject)`
  // to assimilate the "thenable": that fires a native `then` that rejects, while
  // resolve/reject are never invoked — the awaiting caller hangs forever and the
  // rejection surfaces as unhandled. The first Simulator run of the Apple Health
  // sync shipped exactly this: a switch that did nothing, with 4504 green tests
  // behind it, because a plain-object fake has no `then` and cannot see the
  // trap. The sanctioned shape destructures from the awaited module namespace
  // (`const { Share } = await import('@capacitor/share')`) or wraps the proxy in
  // a plain object. This scan pins the `.then(` form; the behavioural half is
  // `useHealthSync.test.ts`, whose fake goes through the real `registerPlugin`.
  const PLUGIN_IMPORT_THEN = /import\(\s*['"](?:@capacitor\/|@capgo\/|capacitor-)[^'"]+['"]\s*\)\s*\.then\(/g

  it('no dynamic Capacitor plugin import is chained with .then(', () => {
    const files = getSourceFiles().filter(f => /\.(ts|vue)$/.test(f.path) && !f.path.includes('__tests__'))
    // Non-vacuity: the walker must reach the files that dynamically import a
    // plugin, or this scan proves nothing.
    const dynamicImporters = files.filter(f => /import\(\s*['"](?:@capacitor\/|@capgo\/)/.test(stripComments(f.content)))
    expect(dynamicImporters.map(f => f.path)).toEqual(
      expect.arrayContaining([join('composables', 'useAppShare.ts'), join('composables', 'useHealthSync.ts')]),
    )

    const violations: string[] = []
    for (const file of files) {
      for (const match of stripComments(file.content).matchAll(PLUGIN_IMPORT_THEN)) {
        violations.push(
          `${file.path} — \`${match[0]}…\` resolves a promise with whatever the callback ` +
          `returns; if that is the plugin proxy, the engine calls its \`then\` as a plugin ` +
          `method and the await never settles (#1420). Destructure from the awaited ` +
          `module instead: \`const { X } = await import(…)\`.`,
        )
      }
    }
    expect(violations).toEqual([])
  })
})

describe('Invariant: every merge timestamp has an authority that moves it (LIFT-1401)', () => {
  const REMOTE_ROWS = readFileSync(join(SRC_DIR, 'lib', 'remoteRows.ts'), 'utf-8')

  const migrationFiles = readdirSync(MIGRATIONS_DIR)
    .filter(f => f.endsWith('.sql'))
    .sort()
    .map(f => ({ name: f, sql: stripSqlComments(readFileSync(join(MIGRATIONS_DIR, f), 'utf-8')) }))
  const MIGRATION_SQL = migrationFiles.map(f => f.sql).join('\n')

  /**
   * Each remote-row mapper, with the table it maps and the name of its row
   * parameter.
   *
   * The table name comes from the mapper's own `Tables<'…'>` parameter, so the
   * two halves (which row shape, which merge input) are read off one
   * declaration and cannot be paired wrongly here.
   */
  interface Mapper { body: string; table: string; param: string }

  function mapperBodies(src: string): Mapper[] {
    const out: Mapper[] = []
    // Split on the export boundary so each mapper is inspected in isolation —
    // a lazy scan across the file would let one mapper's `updated_at` vouch for
    // the next one's table.
    for (const chunk of src.split(/\bexport\s+function\s+/).slice(1)) {
      const body = chunk.slice(0, chunk.indexOf('\n}\n') + 1 || undefined)
      const table = /Tables<'(\w+)'>/.exec(body)
      if (!table) continue
      // An unparseable parameter (a destructured one, say) is reported as '',
      // NOT dropped: a mapper that falls out of this list silently stops being
      // checked, which is the failure mode the derivation exists to avoid.
      const param = /^\w+\s*\(\s*([A-Za-z_$][\w$]*)\s*:/.exec(stripComments(body))
      out.push({ body, table: table[1].toLowerCase(), param: param ? param[1] : '' })
    }
    return out
  }

  /**
   * Tables whose remote-row mapper builds an `updated_at` — i.e. the tables
   * whose rows become `Timestamped` inputs to `mergeEntities`.
   */
  function mergeTimestampedTables(src: string): string[] {
    return [...new Set(
      mapperBodies(src).filter(m => /\bupdated_at\b/.test(m.body)).map(m => m.table),
    )]
  }

  /**
   * The expressions a mapper assigns to `updated_at`, narrowed to the ones that
   * read something off the row — which drops the `{ updated_at: string }` in
   * the return-type annotation and keeps the real derivation.
   *
   * The value ends at the property separator (`,` for an object member, `}` for
   * the last one); no expression in this file carries a call argument, so a
   * comma cannot appear inside one.
   */
  function stampExpressions(m: Mapper): string[] {
    if (!m.param) return []
    return [...stripComments(m.body).matchAll(/\bupdated_at\s*:\s*([^,}\n]+)/g)]
      .map(x => x[1].trim())
      .filter(expr => expr.includes(`${m.param}.`))
  }

  /**
   * Tables the migrations attach a `before update` → `update_updated_at_column`
   * trigger to.
   *
   * Tokenized on `;` so a lazy run cannot stitch one table's `create trigger`
   * onto another statement's `execute function` (the same isolation
   * `policyStatements` needs). A trigger spelled some other way (`before insert
   * or update`) is not matched — that direction fails LOUDLY as a reported
   * violation rather than passing silently, which is the safe way for this scan
   * to be wrong.
   */
  function triggerStampedTables(sql: string): Set<string> {
    const re = new RegExp(
      `create\\s+trigger\\s+\\w+\\s+before\\s+update\\s+on\\s+(?:only\\s+)?["']?${SCHEMA}(\\w+)["']?` +
        `[\\s\\S]*?execute\\s+(?:function|procedure)\\s+update_updated_at_column\\s*\\(`,
      'i',
    )
    const out = new Set<string>()
    for (const stmt of sql.split(';')) {
      const m = re.exec(stmt)
      if (m) out.add(m[1].toLowerCase())
    }
    return out
  }

  /**
   * `table.trigger` pairs a migration disables and never re-enables.
   *
   * Checked PER FILE because `db push` runs each migration in its own
   * transaction: a suppression that leans on a later file to undo it leaves the
   * trigger dead for however long that file takes to land — and, on a database
   * that skipped the later file, forever. `20260909000000` suppresses
   * `trg_exercises_updated_at` around its `bar_weight` backfill and re-enables
   * it in the same file, which is the shape this keeps.
   */
  function triggersLeftDisabled(sql: string): string[] {
    const pending = new Set<string>()
    const pair = (verb: string) =>
      new RegExp(`alter\\s+table\\s+(?:only\\s+)?["']?${SCHEMA}(\\w+)["']?\\s+${verb}\\s+trigger\\s+(\\w+)`, 'gi')
    for (const m of sql.matchAll(pair('disable'))) pending.add(`${m[1].toLowerCase()}.${m[2].toLowerCase()}`)
    for (const m of sql.matchAll(pair('enable'))) pending.delete(`${m[1].toLowerCase()}.${m[2].toLowerCase()}`)
    return [...pending]
  }

  /** The first balanced `{`…`}` block after `marker`, re-anchored at `at`. */
  function rowLiteral(source: string, marker: string, at: string): string {
    const start = source.indexOf(marker)
    if (start === -1) return ''
    const from = source.indexOf(at, start + marker.length)
    if (from === -1) return ''
    const open = source.indexOf('{', from)
    if (open === -1) return ''
    let depth = 0
    for (let i = open; i < source.length; i++) {
      if (source[i] === '{') depth++
      else if (source[i] === '}' && --depth === 0) return source.slice(open, i + 1)
    }
    return ''
  }

  /** Column keys in an upsert row literal, conditional spreads included. */
  function columnKeys(literal: string): Set<string> {
    const keys = new Set<string>()
    for (const m of stripComments(literal).matchAll(/(?:^|[{,])\s*([a-z_][a-z0-9_]*)\s*:/gm)) keys.add(m[1])
    return keys
  }

  /**
   * The upsert producer that owns each table's row. Only the producer LIST is
   * written here (the same granularity as LIFT-1039's and LIFT-1387's); the
   * columns are derived from the source. `user_preferences` is present as the
   * positive control — it is the one table that stamps client-side, so it
   * proves the column scan can see an `updated_at` when there is one, and the
   * merge-timestamped tables' empty result is not the scan silently failing.
   */
  const PRODUCERS: Record<string, { file: string; marker: string; at: string }> = {
    exercises: { file: 'workout.ts', marker: 'function _buildExerciseUpsert', at: 'return {' },
    sets: { file: 'workout.ts', marker: 'function _buildSetUpsert', at: 'return {' },
    bodyweight_entries: { file: 'bodyweight.ts', marker: '_enqueueEntryUpsert(', at: 'const row = {' },
    user_preferences: { file: 'preferences.ts', marker: '_persist() {', at: 'const row = {' },
  }

  const producerColumns = (table: string): Set<string> => {
    const p = PRODUCERS[table]
    if (!p) return new Set()
    return columnKeys(rowLiteral(readFileSync(join(STORES_DIR, p.file), 'utf-8'), p.marker, p.at))
  }

  it('the scans find real mappers, triggers and row literals (non-vacuity)', () => {
    // Every mapper that feeds the merge — `sets` since per-set last-write-wins
    // (LIFT-1523). If this ever returned nothing (or everything) the invariant
    // below would pass for the wrong reason.
    const merged = mergeTimestampedTables(REMOTE_ROWS)
    expect(merged).toContain('exercises')
    expect(merged).toContain('bodyweight_entries')
    expect(merged).toContain('sets')
    // Every real mapper builds a stamp now, so prove the derivation still
    // discriminates on a mapper that does not.
    expect(mergeTimestampedTables(
      "export function mapRemoteWidget(row: Tables<'widgets'>) {\n  return { id: row.id }\n}\n",
    )).toEqual([])

    // The trigger scan must discriminate between tables, not answer "yes" for
    // every table in the corpus.
    const stamped = triggerStampedTables(MIGRATION_SQL)
    expect(stamped).toContain('exercises')
    expect(stamped).toContain('bodyweight_entries')
    expect(stamped).toContain('sets')
    expect(stamped.has('user_preferences')).toBe(false)

    // Each producer's real row literal, not a parameter type or an empty
    // string. `user_preferences` is the positive control for `updated_at`.
    expect(producerColumns('exercises')).toContain('bar_weight')
    expect(producerColumns('sets')).toContain('estimated_1rm')
    expect(producerColumns('bodyweight_entries')).toContain('weight')
    expect(producerColumns('user_preferences')).toContain('updated_at')
  })

  it('flags a table with neither authority (self-test)', () => {
    // The scans, run over SQL and a producer that omit both halves.
    expect(triggerStampedTables('create trigger t before update on widgets for each row execute function other();')
      .has('widgets')).toBe(false)
    expect(columnKeys('{ id: x.id, user_id: u, ...(x.m ? { input_mode: x.m } : {}) }').has('updated_at')).toBe(false)
    // …and the disable/enable pairing, in both directions.
    expect(triggersLeftDisabled('alter table a disable trigger t;')).toEqual(['a.t'])
    expect(triggersLeftDisabled('alter table a disable trigger t; update a set x = 1; alter table a enable trigger t;'))
      .toEqual([])
  })

  // ── The other half of the same rule: the mapper must READ the column ───────
  // A trigger that moves `updated_at` buys nothing if the mapper derives the
  // merge stamp from a different column, and that is not hypothetical:
  // `mapRemoteBodyweightEntry` built it from `created_at` — `default now()`,
  // frozen for the life of the row — while its sibling one function down read
  // `updated_at` (LIFT-1402). The local stamp is rewritten by `updateEntry` on
  // every correction, so the two sides tied, `mergeEntities` gave the tie to
  // local, and `_fetchFromSupabase` re-upserted the stale weight over the other
  // device's fix: a remote bodyweight edit could never win, and the user's only
  // evidence was that the number they had corrected was wrong again.
  //
  // LIFT-1401's scan above could not see it. It asks whether SOMETHING stamps
  // the table's column, and answers yes — from the migrations, which are right.
  // The gap was between the column and the mapper, and it survived because the
  // two mappers were never compared: `remoteRows.test.ts` asserted the mapped
  // DOMAIN fields, and every fixture in the suite built a freshly-inserted row
  // where `created_at` and `updated_at` coincide, under which the wrong column
  // is indistinguishable from the right one.
  //
  // Derived, like everything else here: a future mapper is covered the day it
  // is written, rather than the day someone remembers to add it to a list.
  it('every merge-timestamped mapper derives the stamp from the row updated_at column', () => {
    const violations: string[] = []
    for (const mapper of mapperBodies(REMOTE_ROWS)) {
      if (!/\bupdated_at\b/.test(mapper.body)) continue
      const exprs = stampExpressions(mapper)
      const wrong = exprs.filter(e => !e.includes(`${mapper.param}.updated_at`))
      if (exprs.length === 0 || wrong.length > 0) {
        violations.push(
          `${mapper.table}: the mapper's merge stamp is \`${exprs.join(' / ') || '(not read off the row)'}\`, ` +
            `which never reads \`${mapper.param}.updated_at\`. That column is the only one the ` +
            "`update_updated_at_column()` trigger moves — `created_at` is `default now()` and is " +
            'frozen for the life of the row, so the remote side of every merge ties with whatever ' +
            'this device last adopted, `mergeEntities` scores a tie as a LOCAL win, and the stale ' +
            'copy is re-upserted over the other device\'s edit (LIFT-1402).',
        )
      }
    }
    expect(violations).toEqual([])
  })

  it('the stamp scan reads real expressions and flags the created_at form (self-test)', () => {
    // Non-vacuity: the real mappers parse, and the return-type annotation's
    // `{ updated_at: string }` does not masquerade as the derivation.
    const mappers = mapperBodies(REMOTE_ROWS)
    expect(mappers.map(m => m.table)).toEqual(expect.arrayContaining(['exercises', 'bodyweight_entries', 'sets']))
    for (const m of mappers) expect(m.param).toBe('row')
    for (const table of ['exercises', 'bodyweight_entries', 'sets']) {
      const exprs = stampExpressions(mappers.find(m => m.table === table)!)
      expect(exprs).toHaveLength(1)
      expect(exprs[0]).toContain('row.updated_at')
      expect(exprs[0]).not.toBe('string')
    }

    // The defect's exact shape, which must not parse as compliant.
    const buggy: Mapper = {
      table: 'widgets',
      param: 'row',
      body: "mapRemoteWidget(\n  row: Tables<'widgets'>,\n): (Widget & { updated_at: string }) | null {\n" +
        '  return { ...w, updated_at: row.created_at || new Date().toISOString() }\n}\n',
    }
    expect(stampExpressions(buggy)).toEqual(['row.created_at || new Date().toISOString()'])
    expect(stampExpressions(buggy)[0]).not.toContain('row.updated_at')

    // A mapper whose parameter the scan cannot read stays IN the list with an
    // empty param and reports no expression — so it fails the invariant loudly
    // rather than dropping out of every check in this describe.
    const unparseable = mapperBodies(
      "export function mapRemoteWidget({ id }: Tables<'widgets'>) {\n  return { id, updated_at: 'x' }\n}\n",
    )
    expect(unparseable.map(m => m.table)).toEqual(['widgets'])
    expect(unparseable[0].param).toBe('')
    expect(stampExpressions(unparseable[0])).toEqual([])
    expect(mergeTimestampedTables("export function mapRemoteWidget({ id }: Tables<'widgets'>) {\n" +
      "  return { id, updated_at: 'x' }\n}\n")).toEqual(['widgets'])
  })

  it('every merge-timestamped table has a producer listed here', () => {
    // A new LWW-merged table must not skip the producer half of the check by
    // simply being absent from the map above.
    const missing = mergeTimestampedTables(REMOTE_ROWS).filter(t => !PRODUCERS[t])
    expect(missing, missing.join(', ') + ' map a remote `updated_at` into the ' +
      'last-write-wins merge but name no upsert producer here, so nothing ' +
      'checks whether the client stamps the column. Add the producer.',
    ).toEqual([])
  })

  it('every merge-timestamped table is stamped by a trigger or by its producer', () => {
    const stamped = triggerStampedTables(MIGRATION_SQL)
    const violations: string[] = []
    for (const table of mergeTimestampedTables(REMOTE_ROWS)) {
      if (stamped.has(table)) continue
      if (producerColumns(table).has('updated_at')) continue
      violations.push(
        `${table}.updated_at feeds the last-write-wins merge, but no client ` +
          'upsert sends it and no migration attaches an ' +
          '`update_updated_at_column()` trigger to the table. Its stamp is ' +
          'then frozen at the INSERT-time `default now()` forever, every merge ' +
          'is a tie, `mergeEntities` scores a tie as a LOCAL win, and a remote ' +
          'edit can never win — the device that is behind re-upserts its stale ' +
          'row over the other one and never converges (LIFT-1401). Attach the ' +
          'trigger in a migration, or send the column from the producer.',
      )
    }
    expect(violations).toEqual([])
  })

  it('a migration that disables a trigger re-enables it in the same file', () => {
    const violations: string[] = []
    for (const { name, sql } of migrationFiles) {
      for (const pair of triggersLeftDisabled(sql)) {
        violations.push(
          `${name} disables ${pair} and never re-enables it. Each migration is ` +
            'one transaction, so a suppression undone by a LATER file leaves ' +
            'the trigger dead until that file lands — and dead forever on a ' +
            'database that never applies it. Re-enable it in the same file.',
        )
      }
    }
    expect(violations).toEqual([])
  })
})

// ── Invariant: one owner fires a save's haptic (LIFT-1448) ──────────

/**
 * A saved set earns exactly ONE celebration and exactly ONE haptic pattern,
 * decided together by `decideSetCeremony` and fired once by
 * `useSetLogCeremony`. Before LIFT-1448 each celebration composable owned a
 * haptic of its own and the call site added another, which shipped both halves
 * of the failure: the PR lane fired `notifySuccess()` twice (two native haptics
 * back-to-back collapse into a muddy buzz on Capacitor/iOS), while the
 * first-set lane's haptic lived INSIDE a present call that no-ops under the
 * celebrations opt-out — and that lane also suppresses the routine light tap,
 * so a brand-new lifter with celebrations off got nothing at all.
 *
 * Two structural rules, because they fail differently: a presenter that
 * re-acquires `useHaptics` adds a second owner, and a second CALL SITE for a
 * presenter bypasses the decision entirely (no arbitration, no haptic).
 *
 * Derived, not enumerated: the presenter list is read out of
 * `useSetLogCeremony`'s own imports, so a fourth celebration surface joins both
 * rules by being wired into the pipeline. A hardcoded list would only ever pin
 * the three that existed when this was written — the enumeration-drift class of
 * REPLAYABLE_COLUMNS (LIFT-1039) and LOCAL_ONLY_SET_FIELDS (#1357).
 */
describe('Invariant: one owner fires a save-ceremony haptic (LIFT-1448)', () => {
  const CEREMONY = join('composables', 'useSetLogCeremony.ts')

  /** `{ fn: 'presentPRBurst', module: 'composables/usePRBurst.ts' }` per presenter. */
  function presenters(): { fn: string; module: string }[] {
    const ceremony = getSourceFiles().find(f => f.path === CEREMONY)
    expect(ceremony, CEREMONY + ' owns the post-save pipeline').toBeDefined()
    const out: { fn: string; module: string }[] = []
    // `const { presentPRBurst } = usePRBurst()` — the destructure names the
    // function, the composable call names the module it came from.
    const re = /const\s*\{\s*(present\w+)[^}]*\}\s*=\s*(use\w+)\(\)/g
    for (const m of stripComments(ceremony!.content).matchAll(re)) {
      out.push({ fn: m[1], module: join('composables', m[2] + '.ts') })
    }
    return out
  }

  it('reads the real pipeline and finds every celebration presenter (non-vacuity)', () => {
    const found = presenters()
    // The three surfaces a save can earn. If any drops out of the scan, both
    // rules below pass vacuously for it.
    expect(found.map(p => p.fn).sort()).toEqual([
      'presentFirstSetCelebration',
      'presentGoalCelebration',
      'presentPRBurst',
    ])
    const paths = getSourceFiles().map(f => f.path)
    for (const p of found) {
      expect(paths, p.fn + ' resolves to ' + p.module).toContain(p.module)
    }
  })

  it('no celebration composable fires a haptic of its own', () => {
    const files = getSourceFiles()
    const violations: string[] = []
    for (const { fn, module } of presenters()) {
      const source = files.find(f => f.path === module)
      if (!source) continue
      if (/\buseHaptics\b/.test(stripComments(source.content))) {
        violations.push(
          `${module} (${fn}) reaches for useHaptics. The save's single haptic is ` +
            'decided with the celebration in lib/setCeremony.ts and fired once by ' +
            'useSetLogCeremony — a presenter firing its own adds a second owner, ' +
            'which is how every PR came to buzz twice. Return the pattern from ' +
            'decideSetCeremony instead.',
        )
      }
    }
    expect(violations).toEqual([])
  })

  it('every presenter is called from the ceremony pipeline and nowhere else', () => {
    const violations: string[] = []
    for (const { fn, module } of presenters()) {
      const callers = getSourceFiles()
        .filter(f => f.path !== CEREMONY && f.path !== module)
        // A call, not a re-export: the name followed by an open paren.
        .filter(f => new RegExp('\\b' + fn + '\\s*\\(').test(stripComments(f.content)))
        .map(f => f.path)
      if (callers.length > 0) {
        violations.push(
          `${callers.join(', ')} call ${fn} directly. Every celebration goes ` +
            'through runSetCeremony so exactly one surface is presented and ' +
            'exactly one haptic fires; a second call site stacks two full-screen ' +
            'moments and skips the haptic entirely.',
        )
      }
    }
    expect(violations).toEqual([])
  })
})

/**
 * The `as unknown as Json` double cast lives in ONE module (LIFT-1493).
 *
 * A jsonb column accepts anything, so its cast is the last place a shape is
 * checked before the value leaves the device. `as unknown as Json` checks
 * nothing: it exists only because `Json`'s `{ [key: string]: Json | undefined }`
 * arm rejects `interface` types (no implicit index signature) however JSON-safe
 * their contents are, so the cast was the shortest way past a complaint that was
 * never about serializability. It also waves through the values that genuinely
 * are NOT serializable — a `Date` that reads back as a string, a `Map` that
 * reads back as `{}` — and `user_preferences` is the last-write-wins blob with
 * no reconciliation pass, so whatever it accepts propagates to every device.
 *
 * `toJsonColumn` keeps the one cast behind a structural constraint
 * (`jsonColumns.typecheck.ts` pins that the constraint still rejects). The ban
 * is on the DOUBLE cast only: `progression.ts`'s single `stored.xpPerSet as Json`
 * widens an untrusted value on its way INTO a parse guard, which is the safe
 * direction and the opposite of this.
 */
describe('Invariant: the Json double cast lives in jsonColumns (LIFT-1493)', () => {
  const OWNER = join('lib', 'jsonColumns.ts')
  const DOUBLE_CAST = /\bas\s+unknown\s+as\s+Json\b/

  it('finds the owner still holding the cast (non-vacuity)', () => {
    const owner = getSourceFiles().find(f => f.path === OWNER)
    expect(owner, OWNER + ' owns the one sanctioned cast').toBeDefined()
    expect(DOUBLE_CAST.test(stripComments(owner!.content))).toBe(true)
  })

  it('routes the preferences blob through toJsonColumn', () => {
    // The call site the rule was written for. If it stopped calling the helper,
    // the scan below would pass while the blob went back to an unchecked cast.
    const store = getSourceFiles().find(f => f.path === join('stores', 'preferences.ts'))
    expect(store).toBeDefined()
    expect(stripComments(store!.content)).toMatch(/toJsonColumn\s*\(/)
  })

  it('has no other file casting its way into a Json column', () => {
    const offenders = getSourceFiles()
      .filter(f => f.path !== OWNER && DOUBLE_CAST.test(stripComments(f.content)))
      .map(f => f.path)

    expect(offenders, offenders.length === 0 ? '' :
      offenders.join(', ') + ' cast to Json with `as unknown as Json`, which ' +
      'proves nothing about the value being written to a jsonb column — a Date ' +
      'reads back as a string on the next device and a Map reads back as `{}`. ' +
      'Call `toJsonColumn` from lib/jsonColumns.ts instead: same result, but the ' +
      'payload has to be structurally JSON-safe to compile.',
    ).toEqual([])
  })
})

// ── Invariant: the weekly target's range belongs to the field (LIFT-1505) ──
//
// `setWeeklyTarget` clamped to [1, 7] and was the ONLY writer that did. Both
// hydration boundaries adopted the value raw — `load()` spread it out of the
// `user-progression` blob, `_fetchFromSupabase` took `data.weekly_target` from
// a column the migration declares with no CHECK constraint — so the clamp was a
// property of one code path rather than of the field. `evaluateWeek` compares
// the value bare (`daysTrainedThisWeek >= effectiveTarget`), so a high value
// froze every streak forever and a zero counted every week including untrained
// ones, in both cases silently and permanently, and `_syncToSupabase` pushed
// the corruption back out to every other device.
//
// The scan is derived rather than a list of the boundaries that exist today:
// `setStarterTheme` turned out to be a fourth writer nobody had counted, and an
// enumeration would only ever pin the call sites it was written against.

describe('Invariant: every weekly-target write goes through the range guard (LIFT-1505)', () => {
  /**
   * `<receiver>.weeklyTarget = <rhs>` — an assignment, never a comparison. The
   * `(?!=)` is what separates `x.weeklyTarget =` from `x.weeklyTarget ===`, and
   * `<=` / `>=` never reach it because a non-space character precedes the `=`.
   */
  const ASSIGNMENT = /\.(weeklyTarget|pendingTargetChange)\s*=(?!=)([^\n]*)/g

  /** Locals bound straight from a guard, e.g. `const clamped = sanitizeWeeklyTarget(days)`. */
  function sanitizedLocals(source: string): Set<string> {
    const re = /(?:const|let)\s+(\w+)\s*=\s*sanitize(?:WeeklyTarget|PendingTargetChange)\s*\(/g
    return new Set([...source.matchAll(re)].map(m => m[1]))
  }

  /**
   * A right-hand side that cannot put an out-of-range value in the field: the
   * guard itself, a local bound from it, `null` (clearing a staged change), a
   * read of the already-guarded `pendingTargetChange` (the Monday promotion),
   * or an integer literal inside the range — bounds imported from `xp.ts`, so a
   * literal can't outlive a narrowing of the range it was written against.
   */
  function isGuarded(rhs: string, locals: Set<string>): boolean {
    const expr = rhs.trim().replace(/[;,]\s*$/, '')
    if (/\bsanitize(?:WeeklyTarget|PendingTargetChange)\s*\(/.test(expr)) return true
    if (expr === 'null') return true
    if (/\.pendingTargetChange\b/.test(expr)) return true
    if (locals.has(expr)) return true
    const literal = Number(expr)
    return Number.isInteger(literal)
      && literal >= MIN_WEEKLY_TARGET
      && literal <= MAX_WEEKLY_TARGET
  }

  /** Every `.weeklyTarget` / `.pendingTargetChange` assignment across src/. */
  function assignments(): { path: string; field: string; rhs: string; guarded: boolean }[] {
    const out: { path: string; field: string; rhs: string; guarded: boolean }[] = []
    for (const { path, content } of getSourceFiles()) {
      const stripped = stripComments(content)
      const locals = sanitizedLocals(stripped)
      for (const m of stripped.matchAll(ASSIGNMENT)) {
        out.push({ path, field: m[1], rhs: m[2].trim(), guarded: isGuarded(m[2], locals) })
      }
    }
    return out
  }

  it('finds the writers in every file that has one (non-vacuity)', () => {
    const found = assignments()
    // A regex that matched nothing would make the rule below pass for a store
    // with no guard at all — the exact failure this invariant exists to catch.
    expect(found.length).toBeGreaterThanOrEqual(10)
    const files = [...new Set(found.map(a => a.path))].sort()
    expect(files).toContain(join('stores', 'progression.ts'))
    expect(files).toContain(join('composables', 'useProgressionCatchUp.ts'))
    // Both fields are in scope: the staged change is what `evaluateWeek` reads
    // as the anti-gaming target and then promotes into `weeklyTarget`.
    expect([...new Set(found.map(a => a.field))].sort())
      .toEqual(['pendingTargetChange', 'weeklyTarget'])
  })

  it('no write can land an out-of-range value in the field', () => {
    const violations = assignments()
      .filter(a => !a.guarded)
      .map(a =>
        `${a.path}: \`.${a.field} = ${a.rhs}\` bypasses sanitizeWeeklyTarget. ` +
          "The range is the field's, not one setter's — an unguarded write " +
          'freezes every streak (high) or counts every untrained week (zero), ' +
          'silently, and _syncToSupabase pushes it to every other device.',
      )
    expect(violations).toEqual([])
  })
})

// ── Invariant: a one-row-per-user table is pushed only after its row is read (LIFT-1515) ──
// Guard: `user_preferences` and `user_progression` hold ONE row per user, and
// each store upserts it whole — so a push carries every field, including the
// ones the user did not just change. On a device that had never read the
// account's row (fresh install, new sign-in, the first sign-in after the
// sign-out wipe) those fields were defaults, and nothing waited for the read:
// a failed first read let the next settings change overwrite the account's
// gyms / coach profile / weight unit, and a committed set delete's
// `removeSetXP` replace its XP history, streaks and unlocks — with every other
// device then adopting the defaults remote-wins.
//
// Both stores now return early from their push until `_accountRowRead` is set
// by a successful read. The rule is DERIVED in both directions that can drift:
// which tables are one-row-per-user comes from the migrations (a `user_id`
// primary key or `unique(user_id)`), and which code pushes them comes from the
// stores' own enqueue calls — so a third such table, or a new push path in one
// of these two stores, is covered by being written rather than by being listed.
// The guard must sit in the SAME method as the enqueue: a check in one caller
// leaves every other path to the push open.

describe('Invariant: a one-row-per-user table is pushed only after its row is read (LIFT-1515)', () => {
  const sql = stripSqlComments(
    readdirSync(MIGRATIONS_DIR)
      .filter(f => f.endsWith('.sql'))
      .sort()
      .map(f => readFileSync(join(MIGRATIONS_DIR, f), 'utf-8'))
      .join('\n'),
  )

  /** Tables keyed by `user_id` alone — a column or table primary key, or `unique(user_id)`. */
  function oneRowPerUserTables(source: string): string[] {
    const keyed = createdTables(source).filter((table) => {
      const body = tableBody(source, table)
      return /\buser_id\s+uuid\b[^,]*\b(?:primary\s+key|unique)\b/i.test(body)
        || /\b(?:primary\s+key|unique)\s*\(\s*user_id\s*\)/i.test(body)
    })
    const altered = [...source.matchAll(new RegExp(
      `alter\\s+table\\s+(?:only\\s+)?["']?${SCHEMA}(\\w+)["']?\\s+add\\s+(?:constraint\\s+\\w+\\s+)?(?:primary\\s+key|unique)\\s*\\(\\s*user_id\\s*\\)`,
      'gi',
    ))].map(m => m[1].toLowerCase())
    return [...new Set([...keyed, ...altered])].sort()
  }

  /** Index of the `)` closing the call whose `(` is at `open`, skipping string literals. */
  function callEnd(source: string, open: number): number {
    let depth = 0
    let quote: string | null = null
    for (let i = open; i < source.length; i++) {
      const ch = source[i]
      if (quote) {
        if (ch === '\\') i++
        else if (ch === quote) quote = null
        continue
      }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue }
      if (ch === '(' || ch === '{' || ch === '[') depth++
      else if (ch === ')' || ch === '}' || ch === ']') {
        depth--
        if (depth === 0) return i
      }
    }
    throw new Error('Unbalanced syncQueue call while scanning for whole-row pushes')
  }

  /** Where each store action / setup-store function starts, with its name. */
  function methodStarts(source: string): { name: string; index: number }[] {
    const re = /^(?: {4}(?:async\s+)?(\w+)\s*(?:<[^>\n]*>)?\s*\([^)]*\)\s*(?::[^{\n]*)?\{\s*$| {2}(?:async\s+)?function\s+(\w+)\s*\()/gm
    return [...source.matchAll(re)].map(m => ({ name: m[1] ?? m[2], index: m.index! }))
  }

  /**
   * Index of the `}` closing the method that starts at `start`, or -1. The
   * push must lie inside it: a signature the regex above cannot read (a
   * callback-typed parameter, say) would otherwise hand its push to the method
   * before it — and let it borrow THAT method's guard.
   */
  function methodEnd(source: string, start: number): number {
    const lineEnd = source.indexOf('\n', start)
    const open = source.lastIndexOf('{', lineEnd === -1 ? source.length : lineEnd)
    if (open < start) return -1
    let depth = 0
    for (let i = open; i < source.length; i++) {
      if (source[i] === '{') depth++
      else if (source[i] === '}' && --depth === 0) return i
    }
    return -1
  }

  /** The return-guard both stores use: nothing is enqueued until the row is read. */
  const GATE = /if\s*\(\s*!\s*this\._accountRowRead\s*\)\s*return\b/

  /** Every store enqueue that writes one of `tables`, and whether its method is gated. */
  function wholeRowPushes(
    files: { name: string; content: string }[],
    tables: string[],
  ): { file: string; method: string; table: string; gated: boolean }[] {
    const out: { file: string; method: string; table: string; gated: boolean }[] = []
    for (const { name, content } of files) {
      const source = stripComments(content)
      const starts = methodStarts(source)
      for (const m of source.matchAll(/syncQueue\s*\.\s*(?:enqueue|enqueueDelete)\s*\(/g)) {
        const open = m.index! + m[0].length - 1
        const call = source.slice(open, callEnd(source, open) + 1)
        const table = tables.find(t =>
          new RegExp(`\\.from\\(\\s*['"\`]${t}['"\`]\\s*\\)|\\btable:\\s*['"\`]${t}['"\`]`).test(call),
        )
        if (!table) continue
        const method = starts.filter(s => s.index < m.index!).pop()
        const inside = method !== undefined && m.index! < methodEnd(source, method.index)
        out.push({
          file: name,
          method: inside ? method.name : '(unattributed)',
          table,
          gated: inside && GATE.test(source.slice(method.index, m.index)),
        })
      }
    }
    return out
  }

  it('derives the one-row-per-user tables from the migrations (non-vacuity)', () => {
    const tables = oneRowPerUserTables(sql)
    // A pattern that matched nothing would leave the rule below with no subject.
    expect(tables).toEqual(expect.arrayContaining(['user_preferences', 'user_progression']))
    // Many-rows-per-user tables must not be swept in: they upsert row by row.
    expect(tables).not.toContain('sets')
    expect(tables).not.toContain('exercises')
    expect(tables).not.toContain('bodyweight_entries')
  })

  it('finds the push in each store that writes such a table (non-vacuity)', () => {
    const pushes = wholeRowPushes(getStoreFiles(), oneRowPerUserTables(sql))
    expect(pushes.map(p => `${p.file}:${p.table}`).sort()).toEqual(
      expect.arrayContaining(['preferences.ts:user_preferences', 'progression.ts:user_progression']),
    )
  })

  it('flags an ungated push and accepts a gated one (self-test)', () => {
    const push = "      syncQueue.enqueue('k', () => supabase!.from('user_progression').upsert(row), { op: 'upsert', table: 'user_progression', row })"
    const ungated = { name: 'x.ts', content: `  actions: {\n    push() {\n      if (!supabase) return\n${push}\n    },\n  },` }
    const gated = { name: 'y.ts', content: `  actions: {\n    push() {\n      if (!this._accountRowRead) return\n${push}\n    },\n  },` }
    // A check in a DIFFERENT method does not gate this one.
    const elsewhere = {
      name: 'z.ts',
      content: `  actions: {\n    check() {\n      if (!this._accountRowRead) return\n    },\n    push() {\n${push}\n    },\n  },`,
    }
    // A signature the scan can't read must not borrow the guard of the method
    // before it: the push is reported unattributed, and so ungated.
    const unreadable = {
      name: 'w.ts',
      content: `  actions: {\n    guarded() {\n      if (!this._accountRowRead) return\n    },\n    push(done: () => void) {\n${push}\n      done()\n    },\n  },`,
    }
    const result = wholeRowPushes([ungated, gated, elsewhere, unreadable], ['user_progression'])
    expect(result.map(r => [r.file, r.method, r.gated])).toEqual([
      ['x.ts', 'push', false],
      ['y.ts', 'push', true],
      ['z.ts', 'push', false],
      ['w.ts', '(unattributed)', false],
    ])
  })

  it('every push of a one-row-per-user table waits until the row has been read', () => {
    const violations = wholeRowPushes(getStoreFiles(), oneRowPerUserTables(sql))
      .filter(p => !p.gated)
      .map(p =>
        `${p.file}: ${p.method}() enqueues a whole-row write to ${p.table} with no ` +
          '`if (!this._accountRowRead) return` before it. The upsert replaces the ' +
          "account's entire row, so on a device that has not read it yet it " +
          'overwrites everything the user did not just change with defaults.',
      )
    expect(violations).toEqual([])
  })
})

// ── Invariant: every auth sign-out names its scope (LIFT-1541) ─────────
// auth-js's `signOut()` defaults to `scope: 'global'`, which revokes every
// refresh token the account holds. useAuth called it bare, so Sign Out on one
// device signed out every other browser, PWA and iPhone the lifter had, and
// one that was open then ran the SIGNED_OUT teardown over writes it had not
// pushed. The default is the cross-device action and nothing at a call site
// shows it, so every call must name its scope. The behavioural half is
// `signOutOtherDevices.test.ts`, against the real client.

describe('Invariant: every auth sign-out names its scope (LIFT-1541)', () => {
  const SIGN_OUT_CALL = /\bauth\s*\??\.\s*signOut\s*\(([^)]*)\)/g

  /** Every `auth.signOut(…)` call in `source` that passes no `scope`. */
  function unscopedSignOuts(source: string): string[] {
    return [...stripComments(source).matchAll(SIGN_OUT_CALL)]
      .filter(m => !/\bscope\s*:/.test(m[1]))
      .map(m => m[0])
  }

  it('finds the sign-out in useAuth.ts (non-vacuity)', () => {
    const callers = getSourceFiles().filter(f => [...stripComments(f.content).matchAll(SIGN_OUT_CALL)].length > 0)
    expect(callers.map(f => f.path)).toContain(join('composables', 'useAuth.ts'))
  })

  it('flags a sign-out with no scope and accepts one that names it (self-test)', () => {
    expect(unscopedSignOuts('await supabase.auth.signOut()')).toHaveLength(1)
    expect(unscopedSignOuts('await supabase?.auth.signOut({})')).toHaveLength(1)
    expect(unscopedSignOuts("await supabase?.auth.signOut({ scope: 'local' })")).toEqual([])
    expect(unscopedSignOuts('// supabase.auth.signOut() signs out every device')).toEqual([])
  })

  it('no source file signs out without naming a scope', () => {
    const violations = getSourceFiles().flatMap(f =>
      unscopedSignOuts(f.content).map(call =>
        `${f.path}: \`${call}\` inherits auth-js's default scope, 'global', which ` +
          'signs the account out on every device it is signed in on. Pass ' +
          "`{ scope: 'local' }` to end this device's session only, or name " +
          "'global' if ending every session is what this call is for.",
      ),
    )
    expect(violations).toEqual([])
  })
})

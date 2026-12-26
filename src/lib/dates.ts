/**
 * Shared local-calendar date helpers.
 *
 * The workout store persists full UTC ISO timestamps (`Date.toISOString()`),
 * but the user's mental model — and every screen in the app — operates on the
 * LOCAL calendar day. These helpers are the single source of truth for that
 * conversion. Deriving a day key from `toISOString().slice(0, 10)` instead
 * shifts evening dates to tomorrow in US timezones (UTC midnight arrives
 * mid-evening local time), which is how the same bug was fixed independently
 * in three components before this module existed.
 */

/**
 * Format a `Date` object as its local-calendar YYYY-MM-DD key.
 * The single source of truth for turning a Date into a day key — use this
 * anywhere a component needs `new Date(...)` → `YYYY-MM-DD` instead of
 * hand-rolling `getFullYear()/getMonth()/getDate()` (which drifted into four
 * divergent copies before this was shared — #918).
 */
export function localDateKey(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Today's date as a local-calendar YYYY-MM-DD key. */
export function todayISO(): string {
  return localDateKey(new Date())
}

/**
 * Convert an ISO timestamp to its local-calendar YYYY-MM-DD key.
 * Unparseable input falls back to the raw date prefix.
 */
export function toLocalDateKey(iso: string): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return iso.slice(0, 10)
  return localDateKey(new Date(t))
}

/**
 * Day key for a stored set/bodyweight date, correct for BOTH storage
 * conventions the app produces:
 *
 *  - **endOfDayISO stamps** (`YYYY-MM-DDT23:59:ss.SSSZ`) — written by every
 *    UI-logged set and bodyweight entry — carry the user's chosen LOCAL day
 *    directly in the prefix. `slice(0, 10)` is the right key; `toLocalDateKey`
 *    would shift it +1 in UTC+ timezones (`…T23:59Z` is the next morning local
 *    in Tokyo).
 *  - **Real-time stamps** (`logSet`'s no-date fallback, legacy data) are true
 *    UTC instants. `toLocalDateKey` returns the correct local day, while
 *    `slice(0, 10)` rolls an Americas-evening set forward to tomorrow.
 *
 * Detection mirrors `sessionSummary.isEndOfDayJitter`: the `23:59` UTC window is
 * the signature of `endOfDayISO()`. A real-time stamp landing in that one-minute
 * UTC window is the same unavoidable edge case that prior art already accepts.
 *
 * Use this for any day-bucketing or local-day comparison of a `set.date` /
 * `entry.date`. A blanket swap to `toLocalDateKey` regresses every UTC+ user on
 * the dominant endOfDayISO path; a blanket `slice(0, 10)` regresses Americas
 * evenings on real-time data. This helper is the single reconciliation point.
 */
export function setDayKey(iso: string): string {
  return isEndOfDayStamp(iso) ? iso.slice(0, 10) : toLocalDateKey(iso)
}

/**
 * Whether `iso` is an `endOfDayISO()` day stamp (`…T23:59:ss.SSSZ`) rather than a
 * real-time instant — the one-minute UTC window is the stamp's signature (see
 * `setDayKey` above). Exported so a consumer that must treat the two storage
 * conventions differently (`healthSampleInstant`, #1420) shares this check
 * instead of re-deriving it.
 */
export function isEndOfDayStamp(iso: string): boolean {
  return iso.slice(11, 16) === '23:59'
}

/**
 * Short locale-aware display date, e.g. "Jan 5".
 * Accepts anything `new Date()` parses; pass date-only keys with a noon
 * suffix (`key + 'T12:00:00'`) to avoid timezone rollover at the boundary.
 */
export function formatShortDate(iso: string): string {
  return formatLocalDay(new Date(iso), SHORT_DATE)
}

/**
 * Display date for a day in the user's history: "Jan 5" this year, "Jan 5, 2025"
 * for any other. History lists run back for years, and a bare "Jan 5" there
 * names one day per year.
 *
 * @param dayKey   local YYYY-MM-DD (`setDayKey`), never a raw timestamp
 * @param todayKey local YYYY-MM-DD of the current day
 */
export function formatHistoryDate(dayKey: string, todayKey: string): string {
  const day = new Date(dayKey + 'T12:00:00')
  return formatLocalDay(day, dayKey.slice(0, 4) === todayKey.slice(0, 4) ? SHORT_DATE : SHORT_DATE_YEAR)
}

/** Chart-axis label for a span longer than a year: "Jan ’25", month and year. */
export function formatAxisMonth(dayKey: string): string {
  return `${formatLocalDay(new Date(dayKey + 'T12:00:00'), MONTH)} ’${dayKey.slice(2, 4)}`
}

// `toLocaleDateString` builds a new Intl formatter on every call, and these
// labels are rendered by the hundred (list rows, chart points). The shared ones
// format in UTC and are handed the LOCAL calendar day as a UTC instant, because
// a formatter pins its time zone when it is built and would name the wrong day
// after the phone crosses into another one.
const SHORT_DATE = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
const SHORT_DATE_YEAR = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const MONTH = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' })

function formatLocalDay(d: Date, format: Intl.DateTimeFormat): string {
  // `format()` throws on an invalid date, where `toLocaleDateString` returned this.
  if (Number.isNaN(d.getTime())) return 'Invalid Date'
  return format.format(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
}

/** Whole days between two local YYYY-MM-DD keys (positive when `b` is later). */
export function daysBetweenISO(a: string, b: string): number {
  return Math.round((new Date(b + 'T00:00:00').getTime() - new Date(a + 'T00:00:00').getTime()) / 86400000)
}

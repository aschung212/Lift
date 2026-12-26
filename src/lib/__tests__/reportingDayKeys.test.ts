/**
 * #1293 — `weeklyGoal` buckets a stored `set.date` through `setDayKey` (#746), not a raw `toLocalDateKey` or a
 * raw `slice(0, 10)`.
 *
 * The app writes dates in TWO conventions and CLAUDE.md names `setDayKey` as
 * the single reconciliation point:
 *   - **endOfDayISO stamps** (`…T23:59:ssZ`) — every UI-logged set and
 *     bodyweight entry — carry the user's chosen LOCAL day in the prefix.
 *     A raw `toLocalDateKey` shifts them +1 day for every user east of UTC.
 *   - **real UTC instants** — `logSet`'s no-date fallback, legacy/imported
 *     rows — where a raw `slice(0, 10)` rolls an Americas evening forward.
 *
 * Both zones are covered deliberately: the east-of-UTC cases are the bug being
 * fixed, and the west-of-UTC cases exist so a future "fix" cannot swing to a
 * blanket `slice(0, 10)` and regress the other convention.
 *
 * These tests force a non-UTC process timezone because CI runs UTC, where both
 * derivations agree — which is exactly why `weeklyGoal.test.ts` (whose fixtures
 * are all local-naive stamps) never caught this.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { computeWeeklyGoal } from '../weeklyGoal'
import type { Exercise } from '../../stores/workout'

afterEach(() => {
  vi.useRealTimers()
})

/** Same helper as `dates.test.ts` — Node honors a runtime `process.env.TZ` swap. */
function withTZ(tz: string, fn: () => void) {
  const prev = process.env.TZ
  process.env.TZ = tz
  try {
    fn()
  } finally {
    process.env.TZ = prev
  }
}

/** `endOfDayISO(day)`'s shape: the prefix IS the user's chosen local day. */
function endOfDay(day: string): string {
  return `${day}T23:59:07.123Z`
}

function makeExercise(
  sets: { date: string; e1RM?: number }[],
  id = 'ex-1',
  tags: string[] = ['Push'],
): Exercise {
  return {
    id,
    name: 'Bench Press',
    tags,
    sets: sets.map((s, i) => ({
      id: `${id}-s${i}`,
      date: s.date,
      weight: 225,
      reps: 5,
      estimated1RM: s.e1RM ?? 250,
    })),
  }
}

// ── computeWeeklyGoal ────────────────────────────────────────────

describe('computeWeeklyGoal day bucketing (#1293)', () => {
  // Sunday 2026-04-26 20:00 — the last day of the Mon Apr 20 – Sun Apr 26 week.
  const sundayEvening = '2026-04-26T20:00:00'

  it('counts TODAY east of UTC, where an endOfDayISO stamp keys to tomorrow', () => {
    withTZ('Asia/Tokyo', () => {
      const ex = makeExercise([
        { date: endOfDay('2026-04-25') }, // Saturday
        { date: endOfDay('2026-04-26') }, // Sunday — the day being trained
      ])
      const result = computeWeeklyGoal([ex], 3, new Date(sundayEvening))

      // A raw toLocalDateKey reads `…T23:59Z` as 08:59 the NEXT morning in JST,
      // pushing Sunday's sets past `endOfToday` — they are dropped for good.
      expect(result.trained).toBe(2)
    })
  })

  it('does not raise a false "streak at risk" alarm on a week that is on track', () => {
    withTZ('Asia/Tokyo', () => {
      const ex = makeExercise([
        { date: endOfDay('2026-04-24') },
        { date: endOfDay('2026-04-25') },
      ])
      // Saturday evening, target 3, trained Fri + Sat: Sunday covers the one
      // still needed. A raw derivation drops Saturday's sets as "tomorrow" and
      // counts Friday's as today's, so it needs two days and finds one.
      const result = computeWeeklyGoal([ex], 3, new Date('2026-04-25T20:00:00'))
      expect(result.atRisk).toBe(false)
    })
  })

  it('keeps the first day of the week inside the window east of UTC', () => {
    withTZ('Asia/Tokyo', () => {
      // Monday's endOfDayISO stamp is the week's opening day; a raw derivation
      // would move it to Tuesday, which is still in-window (silent), so pair it
      // with the previous Sunday, which a raw derivation drags INTO this week.
      const ex = makeExercise([
        { date: endOfDay('2026-04-19') }, // previous Sunday — must NOT count
        { date: endOfDay('2026-04-20') }, // this Monday
      ])
      const result = computeWeeklyGoal([ex], 3, new Date(sundayEvening))
      expect(result.trained).toBe(1)
    })
  })

  it('still counts a real-time evening instant on its LOCAL day west of UTC', () => {
    withTZ('America/Los_Angeles', () => {
      // 2026-04-26 19:00 PDT — the UTC instant has already rolled to the 27th,
      // so a blanket slice(0, 10) would push it past `endOfToday` and drop it.
      const ex = makeExercise([{ date: '2026-04-27T02:00:00.000Z' }])
      const result = computeWeeklyGoal([ex], 3, new Date(sundayEvening))
      expect(result.trained).toBe(1)
    })
  })

  it('merges both conventions onto one day count', () => {
    withTZ('America/Los_Angeles', () => {
      const ex = makeExercise([
        { date: endOfDay('2026-04-26') }, // UI-logged Sunday
        { date: '2026-04-27T02:00:00.000Z' }, // real-time Sunday evening
      ])
      const result = computeWeeklyGoal([ex], 3, new Date(sundayEvening))
      expect(result.trained).toBe(1)
    })
  })
})

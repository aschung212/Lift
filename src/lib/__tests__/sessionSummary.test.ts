import { describe, it, expect } from 'vitest'
import {
  buildSessionSummary,
  formatSessionDate,
  weekRange,
  formatDuration,
} from '../sessionSummary'
import type { Exercise } from '../../stores/workout'

function makeExercise(
  name: string,
  id: string,
  sets: { id: string; weight: number; reps: number; date: string; createdAt?: string }[],
): Exercise {
  return {
    id,
    name,
    tags: [],
    sets: sets.map((s) => ({
      ...s,
      estimated1RM: s.reps === 1 ? Math.round(s.weight) : Math.round(s.weight * (1 + s.reps / 30)),
    })),
  }
}

/**
 * A set the way `logSet` actually writes one: `date` is the chosen calendar day
 * stamped end-of-day (`endOfDayISO`), and `createdAt` is the real instant it was
 * entered. `hhmm` is UTC and deliberately kept mid-afternoon so the instant lands
 * on `day` in every timezone the suite might run under (CI is UTC, Aaron's
 * machine is UTC-7/8) — vitest.config.js pins no TZ.
 */
function loggedSet(
  id: string,
  day: string,
  hhmm: string,
  extra: { weight?: number; reps?: number; createdAtDay?: string } = {},
) {
  return {
    id,
    weight: extra.weight ?? 225,
    reps: extra.reps ?? 5,
    date: `${day}T23:59:12.345Z`,
    createdAt: `${extra.createdAtDay ?? day}T${hhmm}:00.000Z`,
  }
}

/**
 * A `bodyweightLoaded` exercise (LIFT-834): `weight` is the ADDED portion and
 * `bodyweight` is what was captured at log time. Shared by the volume-folding
 * block and the load-naming block (#1385) — the two halves of the same fact.
 */
function bwExercise(
  sets: { id: string; weight: number; reps: number; date: string; bodyweight?: number }[],
): Exercise {
  return {
    id: 'bw',
    name: 'Weighted Pull-up',
    tags: [],
    bodyweightLoaded: true,
    sets: sets.map((s) => ({ ...s, estimated1RM: 0 })),
  }
}

describe('formatSessionDate', () => {
  it('formats a YYYY-MM-DD as "Tue, Apr 22" style', () => {
    // 2026-04-21 was a Tuesday
    expect(formatSessionDate('2026-04-21')).toBe('Tue, Apr 21')
  })

  it('returns the raw input when malformed', () => {
    expect(formatSessionDate('not-a-date')).toBe('not-a-date')
  })
})

describe('weekRange', () => {
  it('returns Mon→Sun for a Tuesday in the middle of a week', () => {
    // 2026-04-21 is a Tuesday, so the week is Mon 2026-04-20 → Sun 2026-04-26
    const wk = weekRange('2026-04-21')
    expect(wk).toEqual([
      '2026-04-20',
      '2026-04-21',
      '2026-04-22',
      '2026-04-23',
      '2026-04-24',
      '2026-04-25',
      '2026-04-26',
    ])
  })

  it('rolls back to Monday when given a Sunday', () => {
    // 2026-04-26 is a Sunday — week should be 2026-04-20..04-26
    const wk = weekRange('2026-04-26')
    expect(wk[0]).toBe('2026-04-20')
    expect(wk[6]).toBe('2026-04-26')
  })
})

describe('formatDuration', () => {
  it('renders sub-minute spans as <1m', () => {
    expect(formatDuration(30_000)).toBe('<1m')
  })

  it('renders minute-only spans without an hour', () => {
    expect(formatDuration(45 * 60_000)).toBe('45m')
  })

  it('renders hour+minute spans together', () => {
    expect(formatDuration(74 * 60_000)).toBe('1h 14m')
  })

  it('drops the trailing 0m on whole hours', () => {
    expect(formatDuration(2 * 3_600_000)).toBe('2h')
  })
})

describe('buildSessionSummary', () => {
  it('returns zeros when no sets exist for the date', () => {
    const summary = buildSessionSummary({
      rawDate: '2026-04-21',
      exercises: [],
    })
    expect(summary.totalVolume).toBe(0)
    expect(summary.setsCompleted).toBe(0)
    expect(summary.exercises).toBe(0)
    expect(summary.bestSet).toBeNull()
    expect(summary.highlights).toEqual([])
    expect(summary.prs).toBe(0)
    expect(summary.repPRs).toBe(0)
  })

  it('aggregates volume, set count, and exercise count for a single day', () => {
    const exercises = [
      makeExercise('Hack Squat', 'ex1', [
        { id: 's1', weight: 405, reps: 6, date: '2026-04-21T15:00:00Z' },
        { id: 's2', weight: 405, reps: 6, date: '2026-04-21T15:10:00Z' },
        { id: 's3', weight: 405, reps: 5, date: '2026-04-21T15:20:00Z' },
      ]),
      makeExercise('RDL', 'ex2', [
        { id: 's4', weight: 315, reps: 8, date: '2026-04-21T15:30:00Z' },
      ]),
      // Different day — must not contribute
      makeExercise('Bench', 'ex3', [
        { id: 's5', weight: 225, reps: 5, date: '2026-04-20T15:00:00Z' },
      ]),
    ]

    const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
    expect(summary.setsCompleted).toBe(4)
    expect(summary.exercises).toBe(2)
    expect(summary.totalVolume).toBe(405 * 6 + 405 * 6 + 405 * 5 + 315 * 8) // 9405
  })

  it('detects an e1RM PR when today beats prior best', () => {
    const exercises = [
      makeExercise('Hack Squat', 'ex1', [
        // Prior days
        { id: 'p1', weight: 405, reps: 5, date: '2026-04-14T15:00:00Z' },
        // Today — beats prior best (505×6 e1RM = 606 vs prior 473)
        { id: 's1', weight: 505, reps: 6, date: '2026-04-21T15:00:00Z' },
      ]),
    ]
    const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
    expect(summary.prs).toBe(1)
    expect(summary.bestSet?.isPR).toBe(true)
    expect(summary.highlights[0].badge).toBe('PR')
  })

  it('does not count a PR when today only ties prior best', () => {
    const exercises = [
      makeExercise('Bench', 'ex1', [
        { id: 'p1', weight: 225, reps: 5, date: '2026-04-14T15:00:00Z' }, // e1RM 263
        { id: 's1', weight: 225, reps: 5, date: '2026-04-21T15:00:00Z' }, // e1RM 263 again
      ]),
    ]
    const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
    expect(summary.prs).toBe(0)
  })

  it('detects a rep PR (same weight, more reps than any prior session)', () => {
    const exercises = [
      makeExercise('Pull-Up', 'ex1', [
        // Prior best at bodyweight 0 lb load: 8 reps
        { id: 'p1', weight: 0, reps: 8, date: '2026-04-14T15:00:00Z' },
        // Today: 10 reps at the same load — that's a rep PR
        { id: 's1', weight: 0, reps: 10, date: '2026-04-21T15:00:00Z' },
      ]),
    ]
    const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
    expect(summary.repPRs).toBe(1)
  })

  it('dedupes PRs to one per exercise even when multiple sets beat prior best', () => {
    const exercises = [
      makeExercise('Hack Squat', 'ex1', [
        { id: 'p1', weight: 405, reps: 5, date: '2026-04-14T15:00:00Z' }, // prior e1RM 473
        // Two PR-setting sets today
        { id: 's1', weight: 505, reps: 6, date: '2026-04-21T15:00:00Z' }, // 606
        { id: 's2', weight: 515, reps: 5, date: '2026-04-21T15:10:00Z' }, // 601
      ]),
    ]
    const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
    expect(summary.prs).toBe(1) // single exercise PR'd, not two
  })

  it('ranks highlights by volume descending', () => {
    const exercises = [
      makeExercise('Leg Curl', 'ex1', [
        { id: 's1', weight: 145, reps: 12, date: '2026-04-21T15:00:00Z' }, // 1740
      ]),
      makeExercise('Hack Squat', 'ex2', [
        { id: 's2', weight: 405, reps: 6, date: '2026-04-21T15:10:00Z' }, // 2430
        { id: 's3', weight: 405, reps: 6, date: '2026-04-21T15:20:00Z' }, // 2430
      ]),
    ]
    const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
    expect(summary.highlights[0].name).toBe('Hack Squat')
    expect(summary.highlights[1].name).toBe('Leg Curl')
  })

  it('picks the highest e1RM set as the best set', () => {
    const exercises = [
      makeExercise('Bench', 'ex1', [
        { id: 's1', weight: 225, reps: 5, date: '2026-04-21T15:00:00Z' }, // e1RM 263
        { id: 's2', weight: 245, reps: 3, date: '2026-04-21T15:10:00Z' }, // e1RM 270
      ]),
    ]
    const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
    expect(summary.bestSet?.load).toEqual({ value: '245', unit: 'lbs' })
    expect(summary.bestSet?.reps).toBe(3)
  })

  it('measures PRs against the baseline in force, as the log sheet does', () => {
    const exercises = [
      makeExercise('Squat', 'ex1', [
        { id: 'old', weight: 500, reps: 5, date: '2026-01-10T15:00:00Z' }, // before the baseline
        { id: 'p1', weight: 365, reps: 5, date: '2026-04-14T15:00:00Z' },
        { id: 's1', weight: 405, reps: 5, date: '2026-04-21T15:00:00Z' },
      ]),
    ]
    expect(buildSessionSummary({ rawDate: '2026-04-21', exercises }).prs).toBe(0)
    const recent = buildSessionSummary({ rawDate: '2026-04-21', exercises, baseline: '2026-03-01' })
    expect(recent.prs).toBe(1)
    expect(recent.bestSet?.isPR).toBe(true)
  })

  it('derives duration from first→last real-time timestamp', () => {
    const exercises = [
      makeExercise('Bench', 'ex1', [
        { id: 's1', weight: 225, reps: 5, date: '2026-04-21T14:00:00Z' },
        { id: 's2', weight: 225, reps: 5, date: '2026-04-21T14:15:00Z' },
        { id: 's3', weight: 225, reps: 5, date: '2026-04-21T14:30:00Z' },
      ]),
    ]
    const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
    expect(summary.duration).toBe('30m')
  })

  it('ignores end-of-day jitter sets when mixed with real-time sets (does not inflate)', () => {
    // Regression: a user logs three real-time sets in a 30-minute window, then
    // adds one bulk-imported set later. The bulk-add lands at 23:59Z. If we
    // include it in the duration max, the span jumps to ~10 hours instead of 30m.
    const exercises = [
      makeExercise('Bench', 'ex1', [
        { id: 's1', weight: 225, reps: 5, date: '2026-04-21T14:00:00Z' },
        { id: 's2', weight: 225, reps: 5, date: '2026-04-21T14:15:00Z' },
        { id: 's3', weight: 225, reps: 5, date: '2026-04-21T14:30:00Z' },
        { id: 's4', weight: 225, reps: 5, date: '2026-04-21T23:59:33.789Z' }, // bulk-add
      ]),
    ]
    const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
    expect(summary.duration).toBe('30m')
  })

  it('reports duration as — when every set is in the end-of-day jitter window', () => {
    const exercises = [
      makeExercise('Bulk-Add', 'ex1', [
        { id: 's1', weight: 225, reps: 5, date: '2026-04-21T23:59:12.345Z' },
        { id: 's2', weight: 225, reps: 5, date: '2026-04-21T23:59:33.789Z' },
      ]),
    ]
    const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
    expect(summary.duration).toBe('—')
  })

  // #1288 — duration read from `createdAt`.
  //
  // Every set logged through the UI is written with `endOfDayISO(day)`, so the
  // pre-#1288 derivation (which only ever looked at `date`) skipped all of them
  // as jitter and reported '—' for literally every session. The real log instant
  // was sitting on `createdAt` the whole time, unread since #846 populated it.
  describe('duration from createdAt (#1288)', () => {
    it('spans a UI-logged session, whose date stamps are all end-of-day', () => {
      const exercises = [
        makeExercise('Bench', 'ex1', [
          loggedSet('s1', '2026-04-21', '14:00'),
          loggedSet('s2', '2026-04-21', '14:20'),
        ]),
        makeExercise('Row', 'ex2', [loggedSet('s3', '2026-04-21', '14:45')]),
      ]
      const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
      expect(summary.duration).toBe('45m')
    })

    it('excludes a set back-dated onto the day from another day', () => {
      // The user trained Tuesday for 30m, then on Friday remembered a fourth set
      // and added it with the date picker set back to Tuesday. Its `createdAt` is
      // Friday. Folding that into the max reports the Tuesday session as '3d 6h'.
      const exercises = [
        makeExercise('Bench', 'ex1', [
          loggedSet('s1', '2026-04-21', '14:00'),
          loggedSet('s2', '2026-04-21', '14:30'),
          loggedSet('s3', '2026-04-21', '15:00', { createdAtDay: '2026-04-24' }),
        ]),
      ]
      const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
      expect(summary.duration).toBe('30m')
    })

    it('reports — when every set on the day was back-dated from elsewhere', () => {
      const exercises = [
        makeExercise('Bench', 'ex1', [
          loggedSet('s1', '2026-04-21', '14:00', { createdAtDay: '2026-04-24' }),
          loggedSet('s2', '2026-04-21', '15:00', { createdAtDay: '2026-04-24' }),
        ]),
      ]
      const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
      expect(summary.duration).toBe('—')
    })

    it('mixes a legacy set with no createdAt into the same span', () => {
      // Pre-#846 sets kept a real-time `date` on the no-date path. They still
      // count, so a history that straddles #846 does not lose its early span.
      const exercises = [
        makeExercise('Bench', 'ex1', [
          { id: 's1', weight: 225, reps: 5, date: '2026-04-21T14:00:00.000Z' },
          loggedSet('s2', '2026-04-21', '14:50'),
        ]),
      ]
      const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
      expect(summary.duration).toBe('50m')
    })

    it('ignores an unparseable createdAt rather than reporting NaN', () => {
      const exercises = [
        makeExercise('Bench', 'ex1', [
          { id: 's1', weight: 225, reps: 5, date: '2026-04-21T23:59:12.345Z', createdAt: 'not-a-date' },
          loggedSet('s2', '2026-04-21', '14:00'),
        ]),
      ]
      const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
      // One usable instant → '<1m', never 'NaN' or 'Infinityh'.
      expect(summary.duration).toBe('<1m')
    })
  })

  it('defaults to lbs and an identity converter', () => {
    const exercises = [
      makeExercise('Bench', 'ex1', [{ id: 's1', weight: 225, reps: 5, date: '2026-04-21T15:00:00Z' }]),
    ]
    const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
    expect(summary.unitLabel).toBe('lbs')
    expect(summary.totalVolume).toBe(225 * 5)
    expect(summary.bestSet?.load).toEqual({ value: '225', unit: 'lbs' })
  })

  it('routes weight fields through toDisplayUnits when supplied', () => {
    const exercises = [
      makeExercise('Bench', 'ex1', [{ id: 's1', weight: 225, reps: 5, date: '2026-04-21T15:00:00Z' }]),
    ]
    const summary = buildSessionSummary({
      rawDate: '2026-04-21',
      exercises,
      unitLabel: 'kg',
      toDisplayUnits: (lb) => +(lb * 0.453592).toFixed(1),
    })
    expect(summary.unitLabel).toBe('kg')
    // The load carries the converter's own rounding, so it reads exactly as the
    // bare number used to — and its unit is the summary's, not a hardcoded lbs.
    expect(summary.bestSet?.load).toEqual({ value: '102.1', unit: 'kg' })
    expect(summary.totalVolume).toBeCloseTo(510.3, 1)
  })

  // ── Bodyweight-loaded volume folding (LIFT-834) ──────────────────
  describe('bodyweight-loaded volume', () => {
    it('folds captured bodyweight into total volume', () => {
      const exercises = [
        bwExercise([{ id: 's1', weight: 25, reps: 8, date: '2026-04-21T15:00:00Z', bodyweight: 160 }]),
      ]
      const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
      expect(summary.totalVolume).toBe(185 * 8) // (160 + 25) × 8, not 25 × 8
    })

    it('gives pure-bodyweight reps (added = 0) volume credit', () => {
      const exercises = [
        bwExercise([{ id: 's1', weight: 0, reps: 10, date: '2026-04-21T15:00:00Z', bodyweight: 170 }]),
      ]
      const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
      expect(summary.totalVolume).toBe(170 * 10) // was 0 before the fold
    })

    it('does not fold when the flag is off, even if a bodyweight is present', () => {
      const exercises: Exercise[] = [
        {
          id: 'bw', name: 'Pull-up', tags: [], bodyweightLoaded: false,
          sets: [{ id: 's1', weight: 25, reps: 8, date: '2026-04-21T15:00:00Z', bodyweight: 160, estimated1RM: 0 }],
        },
      ]
      const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
      expect(summary.totalVolume).toBe(25 * 8)
    })
  })

  /**
   * The summary NAMES the top set's load (#1385).
   *
   * LIFT-834 folded bodyweight into this file's volume math and LIFT-1373 gave
   * every set-history row one formatter for the words, but the summary sat
   * between the two carrying `weight: number` — the bare ADDED portion. So a
   * session of plain pull-ups celebrated "0 × 12" under a "🏆 Best set"
   * heading, directly above `e1RM`, which this same function copies from the
   * stored (bodyweight-FOLDED) value — one card saying the lifter moved
   * nothing and estimating a 224 lb max, and offering to render it into an
   * image they post.
   *
   * The decision belongs here because this is the last place holding the
   * exercise: `WorkoutCompleteView` and the share cards get the summary
   * and nothing else.
   */
  describe('bodyweight-loaded load naming (#1385)', () => {
    it('names a pure-bodyweight top set instead of printing its added 0', () => {
      const exercises = [
        bwExercise([{ id: 's1', weight: 0, reps: 12, date: '2026-04-21T15:00:00Z', bodyweight: 170 }]),
      ]
      const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
      // Null unit, not 'lbs': "Bodyweight lbs" would re-assert the very thing
      // the word denies, so the absence is part of the decision.
      expect(summary.bestSet?.load).toEqual({ value: 'Bodyweight', unit: null })
      expect(summary.highlights[0].load).toEqual({ value: 'Bodyweight', unit: null })
    })

    it('marks an added load with a "+" so it does not read as the whole load', () => {
      const exercises = [
        bwExercise([{ id: 's1', weight: 25, reps: 8, date: '2026-04-21T15:00:00Z', bodyweight: 160 }]),
      ]
      const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
      expect(summary.bestSet?.load).toEqual({ value: '+25', unit: 'lbs' })
    })

    it('keeps saying "0" when the flag is on but nothing was ever folded', () => {
      // No captured bodyweight → `estimated1RM` was computed off the bare
      // weight, so the label must keep describing what the neighbouring e1RM
      // came from rather than claim a bodyweight the set never recorded.
      const exercises = [
        bwExercise([{ id: 's1', weight: 0, reps: 12, date: '2026-04-21T15:00:00Z' }]),
      ]
      const summary = buildSessionSummary({ rawDate: '2026-04-21', exercises })
      expect(summary.bestSet?.load).toEqual({ value: '0', unit: 'lbs' })
    })

    it('never leaks a unit onto the word, and converts the added portion, in kg', () => {
      // Both halves are unit-sensitive and neither is visible in lbs: the kg
      // converter is the identity there, and `unitLabel` defaults to 'lbs'.
      const toKg = (lb: number) => +(lb * 0.453592).toFixed(1)
      const bodyweightOnly = buildSessionSummary({
        rawDate: '2026-04-21',
        exercises: [bwExercise([{ id: 's1', weight: 0, reps: 12, date: '2026-04-21T15:00:00Z', bodyweight: 170 }])],
        unitLabel: 'kg',
        toDisplayUnits: toKg,
      })
      expect(bodyweightOnly.bestSet?.load).toEqual({ value: 'Bodyweight', unit: null })

      const added = buildSessionSummary({
        rawDate: '2026-04-21',
        exercises: [bwExercise([{ id: 's2', weight: 20, reps: 8, date: '2026-04-21T15:00:00Z', bodyweight: 160 }])],
        unitLabel: 'kg',
        toDisplayUnits: toKg,
      })
      expect(added.bestSet?.load).toEqual({ value: '+9.1', unit: 'kg' })
    })
  })
})
